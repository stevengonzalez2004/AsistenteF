'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHmac } = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

Object.assign(process.env, {
    DB_ENGINE: 'pglite',
    DATABASE_URL: '',
    PGLITE_DATA_DIR: 'memory://',
    JWT_SECRET: randomBytes(48).toString('hex'),
    REFRESH_JWT_SECRET: randomBytes(48).toString('hex'),
    AI_PROVIDER: 'disabled',
    FX_PROVIDER: 'off',
    APP_MODE: 'test',
});

const db = require('../src/config/db');
const { PostgresRateLimitStore } = require('../src/utils/postgresRateLimitStore');

const PASS_ADMIN = 'Adm!nSec2026#91';
const PASS_AUDITOR = 'Aud!tSec2026#82';
const PASS_USER_A = 'UserA!Sec2026#73';
const PASS_USER_B = 'UserB!Sec2026#64';
const PASS_USER_C = 'UserC!Sec2026#55';

let server;
let baseUrl;
let ctx = {};

async function reqJson(routePath, { method = 'GET', body, token, headers = {} } = {}) {
    const start = Date.now();
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${routePath}`, {
        method,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = null;
    }
    return {
        status: res.status,
        headers: res.headers,
        body: json,
        raw: text,
        ms: Date.now() - start,
    };
}

before(async () => {
    await require('../scripts/init-local').initialize();
    const [hAdmin, hAudit, hA, hB, hC] = await Promise.all([
        bcrypt.hash(PASS_ADMIN, 10),
        bcrypt.hash(PASS_AUDITOR, 10),
        bcrypt.hash(PASS_USER_A, 10),
        bcrypt.hash(PASS_USER_B, 10),
        bcrypt.hash(PASS_USER_C, 10),
    ]);

    const inserted = await db.query(
        `INSERT INTO usuarios(nombre, correo, rol, password, moneda) VALUES
         ('Admin Sec', 'admin.sec@example.test', 'ADMINISTRADOR', $1, 'USD'),
         ('Auditor Sec', 'auditor.sec@example.test', 'AUDITOR', $2, 'USD'),
         ('Usuario A', 'usera.sec@example.test', 'USUARIO', $3, 'USD'),
         ('Usuario B', 'userb.sec@example.test', 'USUARIO', $4, 'USD'),
         ('Usuario C', 'userc.sec@example.test', 'USUARIO', $5, 'USD')
         RETURNING id, correo, rol`,
        [hAdmin, hAudit, hA, hB, hC]
    );

    const byEmail = new Map(inserted.rows.map((r) => [r.correo, r]));
    ctx.admin = byEmail.get('admin.sec@example.test');
    ctx.auditor = byEmail.get('auditor.sec@example.test');
    ctx.userA = byEmail.get('usera.sec@example.test');
    ctx.userB = byEmail.get('userb.sec@example.test');
    ctx.userC = byEmail.get('userc.sec@example.test');
    ctx.issuedTokens = [];

    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/`;

    // Iniciar sesiones reales para los actores de prueba (skipSuccessfulRequests=true en limiterAuth)
    for (const [key, correo, password] of [
        ['adminToken', ctx.admin.correo, PASS_ADMIN],
        ['auditorToken', ctx.auditor.correo, PASS_AUDITOR],
        ['userAToken', ctx.userA.correo, PASS_USER_A],
        ['userBToken', ctx.userB.correo, PASS_USER_B],
    ]) {
        const login = await reqJson('auth/login', {
            method: 'POST',
            body: { correo, password },
        });
        assert.equal(login.status, 200, `Login inicial falló para ${correo}`);
        ctx[key] = login.body.token;
        ctx.issuedTokens.push(login.body.token, login.body.refreshToken);
    }

    // Crear activos propios de Usuario B para las pruebas anti-IDOR y de aislamiento
    const walletB = await reqJson('finanzas/carteras', {
        method: 'POST',
        token: ctx.userBToken,
        body: { nombre: 'Cartera Privada B', saldo_inicial: 250 },
    });
    assert.equal(walletB.status, 200);
    ctx.carteraB = walletB.body.data;

    const movB = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.userBToken,
        body: {
            tipo: 'GASTO',
            monto: 50,
            cuenta_origen: 'Cartera Privada B',
            categoria: 'Otros',
            descripcion: 'Gasto privado B',
        },
    });
    assert.equal(movB.status, 201);
    ctx.movB = movB.body.data.movimiento;
    assert.ok(ctx.movB?.id, 'No se obtuvo id de movB');

    const groupB = await reqJson('finanzas/grupos', {
        method: 'POST',
        token: ctx.userBToken,
        body: { nombre: 'Grupo Privado B' },
    });
    assert.equal(groupB.status, 200);
    ctx.grupoB = groupB.body.data;

    // Cartera inicial para Usuario A (usada en SEC-09 y SEC-11)
    const walletA = await reqJson('finanzas/carteras', {
        method: 'POST',
        token: ctx.userAToken,
        body: { nombre: 'Cartera Operativa A', saldo_inicial: 100 },
    });
    assert.equal(walletA.status, 200);
    ctx.carteraA = walletA.body.data;
});

after(async () => {
    server?.close();
    await db.pool.end();
});

test('SEC-01 (Positiva, RF-01): Login válido emite JWT HS256 + refreshToken (200) y audita LOGIN', async () => {
    const res = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: ctx.userC.correo, password: PASS_USER_C },
    });
    assert.equal(res.status, 200);
    assert.ok(typeof res.body.token === 'string' && res.body.token.split('.').length === 3);
    assert.ok(typeof res.body.refreshToken === 'string' && res.body.refreshToken.split('.').length === 3);

    const header = JSON.parse(Buffer.from(res.body.token.split('.')[0], 'base64url').toString('utf8'));
    assert.equal(header.alg, 'HS256');
    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    assert.equal(decoded.id, ctx.userC.id);
    assert.equal(decoded.rol, 'USUARIO');

    ctx.userCToken = res.body.token;
    ctx.issuedTokens.push(res.body.token, res.body.refreshToken);

    const audit = await db.query(
        "SELECT id, accion, entidad, entidad_id FROM auditoria WHERE usuario_id=$1 AND accion='LOGIN' ORDER BY id DESC LIMIT 1",
        [ctx.userC.id]
    );
    assert.equal(audit.rows.length, 1);
});

test('SEC-02 (Negativa, RF-01): JWT alterado, expirado (>1800s) y revocado tras logout rechazados con 401', async () => {
    // 1. Firma alterada
    const parts = ctx.userCToken.split('.');
    const badSig = parts[2].slice(0, -1) + (parts[2].endsWith('A') ? 'B' : 'A');
    const tampered = `${parts[0]}.${parts[1]}.${badSig}`;
    const rTampered = await reqJson('usuarios/me/perfil', { token: tampered });
    assert.equal(rTampered.status, 401);

    // 2. Expirado (iat > 1800s atrás)
    const nowSec = Math.floor(Date.now() / 1000);
    const expired = jwt.sign(
        { id: ctx.userC.id, correo: ctx.userC.correo, rol: 'USUARIO', version: 0, iat: nowSec - 1900, exp: nowSec + 300 },
        process.env.JWT_SECRET,
        { algorithm: 'HS256' }
    );
    const rExpired = await reqJson('usuarios/me/perfil', { token: expired });
    assert.equal(rExpired.status, 401);

    // 3. Revocado tras POST /api/auth/logout (token_version)
    const rLogout = await reqJson('auth/logout', { method: 'POST', token: ctx.userCToken, body: {} });
    assert.equal(rLogout.status, 200);
    const rRevoked = await reqJson('usuarios/me/perfil', { token: ctx.userCToken });
    assert.equal(rRevoked.status, 401);
});

test('SEC-03 (Positiva, RF-02): AUDITOR accede (200) a auditoría y dashboard-admin sin hashes ni secretos', async () => {
    const rAudit = await reqJson('reportes/auditoria', { token: ctx.auditorToken });
    assert.equal(rAudit.status, 200);
    assert.ok(Array.isArray(rAudit.body.data.eventos));
    assert.ok(rAudit.body.data.resumen.totalEventos >= 1);

    const rDash = await reqJson('reportes/web/dashboard-admin', { token: ctx.auditorToken });
    assert.equal(rDash.status, 200);
    assert.equal(rDash.body.data.baseDatos.estado, 'UP');

    const serialized = JSON.stringify([rAudit.body, rDash.body]);
    assert.ok(!serialized.includes('$2a$') && !serialized.includes('$2b$'), 'No debe filtrar hashes bcrypt');
    assert.ok(!serialized.includes(process.env.JWT_SECRET), 'No debe filtrar JWT_SECRET');
    assert.ok(!serialized.includes('passwordHash'), 'No debe filtrar clave passwordHash');
});

test('SEC-04 (Negativa, RF-02): AUDITOR bloqueado (403) en escrituras sin recibos en solicitudes; USUARIO bloqueado (403) en admin/auditoría', async () => {
    const rMov = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.auditorToken,
        body: { tipo: 'INGRESO', monto: 50, cuenta_origen: 'Efectivo', categoria: 'Otros' },
    });
    assert.equal(rMov.status, 403);

    const idemKey = 'sec04_auditor_idem_01';
    const rWallet = await reqJson('finanzas/carteras', {
        method: 'POST',
        token: ctx.auditorToken,
        headers: { 'Idempotency-Key': idemKey },
        body: { nombre: 'Bloqueada Auditor', saldo_inicial: 10 },
    });
    assert.equal(rWallet.status, 403);

    const solicitudes = await db.query(
        'SELECT COUNT(*)::int AS total FROM solicitudes WHERE usuario_id=$1 OR clave=$2',
        [ctx.auditor.id, idemKey]
    );
    assert.equal(solicitudes.rows[0].total, 0);

    const rPutUser = await reqJson(`usuarios/${ctx.userA.id}`, {
        method: 'PUT',
        token: ctx.auditorToken,
        body: { rol: 'ADMINISTRADOR' },
    });
    assert.equal(rPutUser.status, 403);

    const rUserAudit = await reqJson('reportes/auditoria', { token: ctx.userAToken });
    assert.equal(rUserAudit.status, 403);

    const rUserList = await reqJson('usuarios', { token: ctx.userAToken });
    assert.equal(rUserList.status, 403);
});

test('SEC-05 (Negativa, RF-03): Bloqueo de auto-escalamiento de privilegios (403) y protección del último administrador (409)', async () => {
    const rSelfEscalate = await reqJson(`usuarios/${ctx.userA.id}`, {
        method: 'PUT',
        token: ctx.userAToken,
        body: { rol: 'ADMINISTRADOR' },
    });
    assert.equal(rSelfEscalate.status, 403);

    const rSelfDisable = await reqJson(`usuarios/${ctx.admin.id}`, {
        method: 'DELETE',
        token: ctx.adminToken,
    });
    assert.equal(rSelfDisable.status, 409);

    const rDemoteLast = await reqJson(`usuarios/${ctx.admin.id}`, {
        method: 'PUT',
        token: ctx.adminToken,
        body: { rol: 'USUARIO' },
    });
    assert.equal(rDemoteLast.status, 409);

    // Acción administrativa legítima que deja traza verificable en SEC-12
    const rPromoteC = await reqJson(`usuarios/${ctx.userC.id}`, {
        method: 'PUT',
        token: ctx.adminToken,
        body: { rol: 'AUDITOR' },
    });
    assert.equal(rPromoteC.status, 200);
    assert.equal(rPromoteC.body.data.rol, 'AUDITOR');
});

test('SEC-06 (Negativa, RNF-02): Anti-IDOR/BOLA impide que Usuario A modifique o lea recursos privados de Usuario B', async () => {
    const rPatchW = await reqJson(`finanzas/carteras/${ctx.carteraB.id}`, {
        method: 'PATCH',
        token: ctx.userAToken,
        body: { nombre: 'Intento IDOR' },
    });
    assert.ok([403, 404].includes(rPatchW.status), `PATCH cartera ajena devolvió ${rPatchW.status}`);

    const rCloseW = await reqJson(`finanzas/carteras/${ctx.carteraB.id}`, {
        method: 'PATCH',
        token: ctx.userAToken,
        body: { cerrar: true },
    });
    assert.ok([403, 404].includes(rCloseW.status), `Cerrar cartera ajena devolvió ${rCloseW.status}`);

    const rPutMov = await reqJson(`movimientos/${ctx.movB.id}`, {
        method: 'PUT',
        token: ctx.userAToken,
        body: { monto: 1, descripcion: 'IDOR Edit' },
    });
    assert.ok([403, 404].includes(rPutMov.status), `PUT movimiento ajeno devolvió ${rPutMov.status}`);

    const rDelMov = await reqJson(`movimientos/${ctx.movB.id}`, {
        method: 'DELETE',
        token: ctx.userAToken,
    });
    assert.ok([403, 404].includes(rDelMov.status), `DELETE movimiento ajeno devolvió ${rDelMov.status}`);

    const rGetGroup = await reqJson(`finanzas/grupos/${ctx.grupoB.id}`, {
        token: ctx.userAToken,
    });
    assert.ok([403, 404].includes(rGetGroup.status), `GET grupo ajeno devolvió ${rGetGroup.status}`);
});

test('SEC-07 (Positiva, RNF-02): Aislamiento verificado: Usuario B conserva carteras, saldos e historial intactos', async () => {
    const rWallets = await reqJson('finanzas/carteras', { token: ctx.userBToken });
    assert.equal(rWallets.status, 200);
    const wB = rWallets.body.data.find((w) => w.id === ctx.carteraB.id);
    assert.ok(wB);
    assert.equal(wB.nombre, 'Cartera Privada B');
    assert.equal(Number(wB.saldo_actual), 200);

    const rHist = await reqJson('movimientos', { token: ctx.userBToken });
    assert.equal(rHist.status, 200);
    const mB = rHist.body.data.find((m) => m.id === ctx.movB.id);
    assert.ok(mB);
    assert.equal(Number(mB.monto), 50);
    assert.equal(mB.descripcion, 'Gasto privado B');
});

test('SEC-08 (Negativa, RF-08): Payloads SQLi y montos fuera de dominio rechazados con 400; tablas íntegras', async () => {
    const sqliLogin = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: "' OR 1=1 --", password: 'x' },
    });
    assert.equal(sqliLogin.status, 400);

    const sqliUserParam = await reqJson(`usuarios/${encodeURIComponent('1; DROP TABLE usuarios;--')}`, {
        token: ctx.adminToken,
    });
    assert.equal(sqliUserParam.status, 400);

    const sqliMovParam = await reqJson(`movimientos/${encodeURIComponent('1; DROP TABLE usuarios;--')}`, {
        method: 'DELETE',
        token: ctx.userAToken,
    });
    assert.equal(sqliMovParam.status, 400);

    for (const monto of [-100, 0, 'NaN', 999999999999, "' OR 1=1 --"]) {
        const rBad = await reqJson('movimientos', {
            method: 'POST',
            token: ctx.userAToken,
            body: {
                tipo: 'INGRESO',
                monto,
                cuenta_origen: 'Cartera Operativa A',
                categoria: 'Otros',
            },
        });
        assert.equal(rBad.status, 400, `Esperaba 400 para monto=${String(monto)}, recibí ${rBad.status}`);
    }

    const integrity = await db.query('SELECT COUNT(*)::int AS total FROM usuarios');
    assert.equal(integrity.rows[0].total, 5);
});

test('SEC-09 (Negativa, RNF-01): Sanitización XSS recursiva y cabeceras Helmet verificadas', async () => {
    const payload = 'Nota <script>alert(1)</script> javascript:alert(1)';
    const r = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.userAToken,
        body: {
            tipo: 'INGRESO',
            monto: 10,
            cuenta_origen: 'Cartera Operativa A',
            categoria: 'Otros',
            descripcion: payload,
        },
    });
    assert.equal(r.status, 201);
    const movCreado = r.body.data.movimiento;
    const desc = String(movCreado?.descripcion || '');
    assert.ok(!/<script/i.test(desc), `Descripción conservó etiqueta <script>: ${desc}`);
    assert.ok(!/javascript\s*:/i.test(desc), `Descripción conservó esquema javascript:: ${desc}`);

    const stored = await db.query('SELECT descripcion FROM movimientos WHERE id=$1', [movCreado.id]);
    assert.ok(!/<script/i.test(stored.rows[0].descripcion));
    assert.ok(!/javascript\s*:/i.test(stored.rows[0].descripcion));

    assert.ok(r.headers.get('content-security-policy'), 'Falta Content-Security-Policy');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
});

test('SEC-11 (Negativa, RF-05): Sobregiro rechazado (409) conservando saldo; colisión de Idempotency-Key rechazada (409)', async () => {
    const beforeW = await db.query('SELECT saldo_actual FROM cuentas WHERE id=$1', [ctx.carteraA.id]);
    const saldoPrevio = Number(beforeW.rows[0].saldo_actual);

    const rOver = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.userAToken,
        body: {
            tipo: 'GASTO',
            monto: saldoPrevio + 500,
            cuenta_origen: 'Cartera Operativa A',
            categoria: 'Otros',
        },
    });
    assert.ok([400, 409].includes(rOver.status));

    const afterW = await db.query('SELECT saldo_actual FROM cuentas WHERE id=$1', [ctx.carteraA.id]);
    assert.equal(Number(afterW.rows[0].saldo_actual), saldoPrevio);

    const idemKey = 'sec11_idem_conflict_01';
    const rFirst = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.userAToken,
        headers: { 'Idempotency-Key': idemKey },
        body: {
            tipo: 'INGRESO',
            monto: 5,
            cuenta_origen: 'Cartera Operativa A',
            categoria: 'Otros',
            descripcion: 'Operación original',
        },
    });
    assert.equal(rFirst.status, 201);

    const rConflict = await reqJson('movimientos', {
        method: 'POST',
        token: ctx.userAToken,
        headers: { 'Idempotency-Key': idemKey },
        body: {
            tipo: 'INGRESO',
            monto: 99,
            cuenta_origen: 'Cartera Operativa A',
            categoria: 'Otros',
            descripcion: 'Cuerpo alterado',
        },
    });
    assert.equal(rConflict.status, 409);
});

test('SEC-10 (Negativa, RNF-01): Fuerza bruta dispara HTTP 429 (limiterAuth) y PostgresRateLimitStore solo guarda key_hash HMAC-SHA256', async () => {
    let saw429 = false;
    for (let i = 0; i < 24; i++) {
        const res = await reqJson('auth/login', {
            method: 'POST',
            body: { correo: ctx.userA.correo, password: `Incorrecta!${i}99` },
        });
        if (res.status === 429) {
            saw429 = true;
            break;
        }
    }
    assert.equal(saw429, true, 'Se esperaba HTTP 429 al superar 20 intentos fallidos en limiterAuth');

    const store = new PostgresRateLimitStore(db, process.env.JWT_SECRET, 'auth_sec10');
    store.init({ windowMs: 60000 });
    const fakeIp = '203.0.113.42';
    const expectedHash = createHmac('sha256', process.env.JWT_SECRET).update(`auth_sec10:${fakeIp}`).digest('hex');

    const h1 = await store.increment(fakeIp);
    const h2 = await store.increment(fakeIp);
    const h3 = await store.increment(fakeIp);
    assert.equal(h1.totalHits, 1);
    assert.equal(h2.totalHits, 2);
    assert.equal(h3.totalHits, 3);

    await store.decrement(fakeIp);
    const rows = (await db.query('SELECT key_hash, total_hits, reset_time FROM af_rate_limits')).rows;
    const target = rows.find((r) => r.key_hash === expectedHash);
    assert.ok(target, 'No se encontró key_hash HMAC-SHA256 en af_rate_limits');
    assert.equal(target.total_hits, 2);
    assert.ok(!JSON.stringify(rows).includes(fakeIp), 'af_rate_limits no debe almacenar la IP en texto plano');

    await store.resetKey(fakeIp);
    const afterReset = await db.query('SELECT 1 FROM af_rate_limits WHERE key_hash=$1', [expectedHash]);
    assert.equal(afterReset.rows.length, 0);
});

test('SEC-12 (Positiva, RF-10): Auditoría SQL confirma LOGIN_FALLIDO, LOGIN, LOGOUT y acción administrativa sin secretos', async () => {
    const res = await db.query(
        "SELECT accion, COUNT(*)::int AS total FROM auditoria GROUP BY accion ORDER BY accion"
    );
    const counts = Object.fromEntries(res.rows.map((r) => [r.accion, r.total]));
    assert.ok((counts.LOGIN_FALLIDO || 0) >= 1, 'Falta LOGIN_FALLIDO en auditoria');
    assert.ok((counts.LOGIN || 0) >= 1, 'Falta LOGIN en auditoria');
    assert.ok((counts.LOGOUT || 0) >= 1, 'Falta LOGOUT en auditoria');
    assert.ok((counts.USUARIO_ACTUALIZADO || 0) >= 1, 'Falta USUARIO_ACTUALIZADO en auditoria');

    const rawAudit = (await db.query('SELECT accion, entidad, entidad_id, detalle FROM auditoria')).rows;
    const serialized = JSON.stringify(rawAudit);
    for (const secret of [PASS_ADMIN, PASS_AUDITOR, PASS_USER_A, PASS_USER_B, PASS_USER_C, process.env.JWT_SECRET, ...ctx.issuedTokens]) {
        assert.ok(!serialized.includes(secret), 'Se detectó secreto/token/password expuesto en auditoria');
    }
});
