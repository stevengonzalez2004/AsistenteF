'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');

const pg = process.env.TEST_CLUSTER_URL;
if (pg && !/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/af_test$/.test(pg)) {
  throw Error('Solo se admite el clúster de prueba local.');
}

Object.assign(process.env, {
  APP_MODE: 'test',
  DB_ENGINE: pg ? 'postgres' : 'pglite',
  DATABASE_URL: pg || '',
  PGLITE_DATA_DIR: 'memory://',
  JWT_SECRET: randomBytes(48).toString('hex'),
  REFRESH_JWT_SECRET: randomBytes(48).toString('hex'),
  GOOGLE_ENABLED: 'false',
  SMTP_ENABLED: 'false',
  AI_PROVIDER: 'disabled',
  FX_PROVIDER: 'off',
});

const db = require('../src/config/db');
const f = require('../src/finance/service');
const mc = require('../src/finance/multicurrency');
const bcrypt = require('bcryptjs');

let server, baseUrl, userActor, userAdmin, userAuditor, walletOrigen, walletDestino, actorPassword;

before(async () => {
  await require('../scripts/init-local').initialize();
  actorPassword = 'F0rmal!Pass2026#';
  const hash = await bcrypt.hash(actorPassword, 10);

  const inserted = (
    await db.query(
      `INSERT INTO usuarios(nombre, correo, password, rol, moneda) VALUES
        ('Actor Formal', 'actor.formal@example.test', $1, 'USUARIO', 'USD'),
        ('Admin Formal', 'admin.formal@example.test', $1, 'ADMINISTRADOR', 'USD'),
        ('Auditor Formal', 'auditor.formal@example.test', $1, 'AUDITOR', 'USD')
      RETURNING id`,
      [hash]
    )
  ).rows.map((r) => r.id);

  [userActor, userAdmin, userAuditor] = inserted;

  walletOrigen = await f.createWallet(userActor, { nombre: 'OrigenFormal', saldo_inicial: 100, moneda: 'USD' });
  walletDestino = await f.createWallet(userActor, { nombre: 'DestinoFormal', saldo_inicial: 0, moneda: 'USD' });

  server = require('../src/app').listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
});

after(async () => {
  server?.close();
  await db.pool.end();
});

async function tokenFor(userId) {
  const row = (await db.query('SELECT rol, correo, token_version FROM usuarios WHERE id=$1', [userId])).rows[0];
  return jwt.sign(
    { id: userId, correo: row.correo, rol: row.rol, version: row.token_version },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '10m' }
  );
}

async function apiCall(token, routePath, method = 'GET', body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extraHeaders,
  };
  const res = await fetch(baseUrl + routePath, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, body: json };
}

async function saldosActor() {
  const rows = (
    await db.query('SELECT id, saldo_actual FROM cuentas WHERE usuario_id=$1 ORDER BY id', [userActor])
  ).rows;
  return Object.fromEntries(rows.map((r) => [r.id, Number(r.saldo_actual)]));
}

test('FORMAL-01 (RF-06): Contraejemplo del incidente contradictorio bloqueado con 409 e idempotencia exacta', async () => {
  const tok = await tokenFor(userActor);

  // 1) Transferencia válida inicial de $60.00 con clave k = 'formal_key_01'
  const tx1 = await apiCall(tok, 'finanzas/transferencias', 'POST', {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '60.00',
    idempotencia: 'formal_key_01',
  });
  assert.equal(tx1.status, 200, JSON.stringify(tx1.body));
  assert.equal(tx1.body.data.repetido, false);

  // 2) Reintento idéntico ($60.00, misma clave) → 200 repetido:true, cero doble débito
  const txReplay = await apiCall(tok, 'finanzas/transferencias', 'POST', {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '60.00',
    idempotencia: 'formal_key_01',
  });
  assert.equal(txReplay.status, 200);
  assert.equal(txReplay.body.data.repetido, true);

  // 3) CONTRAEJEMPLO v1: misma clave 'formal_key_01', monto alterado $40.00 → DEBE ser 409 IDEMPOTENCIA_CONFLICTO
  const txConflict = await apiCall(tok, 'finanzas/transferencias', 'POST', {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '40.00',
    idempotencia: 'formal_key_01',
  });
  assert.equal(txConflict.status, 409, JSON.stringify(txConflict.body));
  assert.equal(txConflict.body.code, 'IDEMPOTENCIA_CONFLICTO');

  // Verificar invariante de saldo exacto ($40.00 y $60.00) y fila única en fin_transferencias
  const s = await saldosActor();
  assert.equal(s[walletOrigen.id], 40);
  assert.equal(s[walletDestino.id], 60);
  const countKey = (
    await db.query(
      "SELECT COUNT(*)::int AS n FROM fin_transferencias WHERE usuario_id=$1 AND idempotencia='formal_key_01'",
      [userActor]
    )
  ).rows[0].n;
  assert.equal(countKey, 1);

  // 4) También validar cabecera Idempotency-Key en POST /api/movimientos con cuerpo mutado → 409
  const mov1 = await apiCall(
    tok,
    'movimientos',
    'POST',
    { tipo: 'INGRESO', monto: 10, cuenta_origen: 'OrigenFormal', categoria: 'Otros' },
    { 'Idempotency-Key': 'formal_hdr_01' }
  );
  assert.ok([200, 201].includes(mov1.status));

  const movConflict = await apiCall(
    tok,
    'movimientos',
    'POST',
    { tipo: 'INGRESO', monto: 99, cuenta_origen: 'OrigenFormal', categoria: 'Otros' },
    { 'Idempotency-Key': 'formal_hdr_01' }
  );
  assert.equal(movConflict.status, 409);

  // Restaurar saldo exacto a $40 / $60 para pruebas siguientes mediante gasto de $10
  const revert = await apiCall(tok, 'movimientos', 'POST', {
    tipo: 'GASTO',
    monto: 10,
    cuenta_origen: 'OrigenFormal',
    categoria: 'Otros',
    descripcion: 'Ajuste post FORMAL-01',
  });
  assert.ok([200, 201].includes(revert.status));
});

test('FORMAL-02 (RF-05): Invariante de no negatividad y conservación patrimonial ante sobregiro y concurrencia', async () => {
  const tok = await tokenFor(userActor);
  const antes = await saldosActor();
  const totalAntes = antes[walletOrigen.id] + antes[walletDestino.id];
  assert.equal(totalAntes, 100);

  // Sobregiro explícito ($80 sobre $40) → 409
  const over = await apiCall(tok, 'finanzas/transferencias', 'POST', {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '80.00',
    idempotencia: 'formal_over_01',
  });
  assert.equal(over.status, 409);
  assert.equal(over.body.code, 'SALDO_INSUFICIENTE');

  // Dos transferencias concurrentes de $30 sobre $40 → solo una prospera
  const [c1, c2] = await Promise.all([
    apiCall(tok, 'finanzas/transferencias', 'POST', {
      origen_id: walletOrigen.id,
      destino_id: walletDestino.id,
      monto: '30.00',
      idempotencia: 'formal_conc_01',
    }),
    apiCall(tok, 'finanzas/transferencias', 'POST', {
      origen_id: walletOrigen.id,
      destino_id: walletDestino.id,
      monto: '30.00',
      idempotencia: 'formal_conc_02',
    }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  const despues = await saldosActor();
  assert.ok(despues[walletOrigen.id] >= 0 && despues[walletDestino.id] >= 0);
  assert.equal(despues[walletOrigen.id] + despues[walletDestino.id], totalAntes);
  assert.equal(despues[walletOrigen.id], 10);
  assert.equal(despues[walletDestino.id], 90);
});

test('FORMAL-03 (RF-02): Propiedad Safety de inmutabilidad bajo rol AUDITOR', async () => {
  const tokAud = await tokenFor(userAuditor);
  const antes = await saldosActor();

  const w1 = await apiCall(tokAud, 'finanzas/transferencias', 'POST', {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '5.00',
    idempotencia: 'formal_aud_01',
  });
  const w2 = await apiCall(tokAud, 'movimientos', 'POST', {
    tipo: 'GASTO',
    monto: 5,
    cuenta_origen: 'OrigenFormal',
    categoria: 'Otros',
  });
  assert.equal(w1.status, 403);
  assert.equal(w1.body.code, 'AUDITOR_READ_ONLY');
  assert.equal(w2.status, 403);
  assert.equal(w2.body.code, 'AUDITOR_READ_ONLY');

  assert.deepEqual(await saldosActor(), antes);
});

test('FORMAL-04 (RF-01): Propiedad Safety de no-resurrección tras RevocarSesionGlobal', async () => {
  const login = await apiCall(null, 'auth/login', 'POST', {
    correo: 'actor.formal@example.test',
    password: actorPassword,
  });
  assert.equal(login.status, 200);
  const { token, refreshToken } = login.body;

  const vBefore = (await db.query('SELECT token_version FROM usuarios WHERE id=$1', [userActor])).rows[0].token_version;
  const logout = await apiCall(token, 'auth/logout', 'POST', {});
  assert.equal(logout.status, 200);

  const vAfter = (await db.query('SELECT token_version FROM usuarios WHERE id=$1', [userActor])).rows[0].token_version;
  assert.equal(vAfter, vBefore + 1);

  const reuseAccess = await apiCall(token, 'usuarios/me/perfil', 'GET');
  assert.equal(reuseAccess.status, 401);

  const reuseRefresh = await apiCall(null, 'auth/refresh', 'POST', { refreshToken });
  assert.equal(reuseRefresh.status, 401);
});

test('FORMAL-05 (RF-03): Invariante de quórum administrativo (admins_activos >= 1)', async () => {
  const tokAdmin = await tokenFor(userAdmin);
  const demoteToAuditor = await apiCall(tokAdmin, `usuarios/${userAdmin}`, 'PUT', { rol: 'AUDITOR' });
  const demoteToUser = await apiCall(tokAdmin, `usuarios/${userAdmin}`, 'PUT', { rol: 'USUARIO' });
  assert.equal(demoteToAuditor.status, 409);
  assert.equal(demoteToUser.status, 409);

  const admins = (
    await db.query("SELECT COUNT(*)::int AS n FROM usuarios WHERE rol IN ('ADMIN','ADMINISTRADOR') AND deleted_at IS NULL")
  ).rows[0].n;
  assert.equal(admins, 1);
});

test('FORMAL-06 (RNF-03): Propiedad Safety de atomicidad ante excepción pre-commit', async () => {
  const antes = await saldosActor();
  const movsAntes = (await db.query('SELECT COUNT(*)::int AS n FROM movimientos WHERE usuario_id=$1', [userActor])).rows[0].n;

  const txInput = {
    origen_id: walletOrigen.id,
    destino_id: walletDestino.id,
    monto: '5.00',
    idempotencia: 'formal_atomic_01',
  };

  await assert.rejects(
    mc.transfer(userActor, txInput, async (...args) => {
      await f.movement(...args);
      throw new Error('EXCEPCION_PRE_COMMIT_FORMAL');
    }),
    /EXCEPCION_PRE_COMMIT_FORMAL/
  );

  // Cero efectos parciales en saldos ni en movimientos
  assert.deepEqual(await saldosActor(), antes);
  const movsTrasFallo = (await db.query('SELECT COUNT(*)::int AS n FROM movimientos WHERE usuario_id=$1', [userActor])).rows[0].n;
  assert.equal(movsTrasFallo, movsAntes);

  // Posteriormente la operación limpia se completa exactamente una vez
  const clean = await mc.transfer(userActor, txInput, f.movement);
  assert.equal(clean.repetido, false);
  const despues = await saldosActor();
  assert.equal(despues[walletOrigen.id], 5);
  assert.equal(despues[walletDestino.id], 95);
  assert.equal(despues[walletOrigen.id] + despues[walletDestino.id], 100);
});
