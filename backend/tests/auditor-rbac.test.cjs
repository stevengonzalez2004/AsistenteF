'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');

const pg = process.env.TEST_CLUSTER_URL;
if (pg && !/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/af_test$/.test(pg)) {
    throw Error('Solo se admite el clúster de prueba local.');
}

Object.assign(process.env, {
    DB_ENGINE: pg ? 'postgres' : 'pglite',
    DATABASE_URL: pg || '',
    PGLITE_DATA_DIR: 'memory://',
    JWT_SECRET: randomBytes(48).toString('hex'),
    REFRESH_JWT_SECRET: randomBytes(48).toString('hex'),
    AI_PROVIDER: 'disabled',
    FX_PROVIDER: 'off',
    APP_MODE: 'test',
});

const db = require('../src/config/db');
const migration006 = fs.readFileSync(
    path.resolve(__dirname, '../../database/migrations/006_rol_auditor.sql'),
    'utf8'
);

let server, url, users;

before(async () => {
    if (pg && (await db.query("SELECT to_regclass('public.usuarios') AS u")).rows[0].u) {
        throw Error('La base de prueba debe estar vacía.');
    }
    await require('../scripts/init-local').initialize();
    users = (
        await db.query(
            "INSERT INTO usuarios(nombre, correo, rol, password) VALUES" +
            "('Ana', 'ana@example.test', 'USUARIO', 'hash_secreto_ana')," +
            "('Ada', 'ada@example.test', 'ADMINISTRADOR', 'hash_secreto_ada')," +
            "('Aud', 'aud@example.test', 'AUDITOR', 'hash_secreto_aud')," +
            "('Leo', 'leo@example.test', 'USUARIO', 'hash_secreto_leo') " +
            "RETURNING id"
        )
    ).rows.map((x) => x.id);

    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    url = 'http://127.0.0.1:' + server.address().port + '/api/';
});

after(async () => {
    server?.close();
    await db.pool.end();
});

async function call(userIdx, routePath, body, method = body ? 'POST' : 'GET', key) {
    const row = (await db.query('SELECT token_version FROM usuarios WHERE id=$1', [users[userIdx]])).rows[0];
    const token = jwt.sign(
        { id: users[userIdx], version: row ? row.token_version : 0 },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
    );
    const headers = {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
    };
    const r = await fetch(url + routePath, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await r.json();
    return { status: r.status, body: json, data: json.data ?? json };
}

test('Migración 006 es idempotente y habilita el rol AUDITOR', async () => {
    await db.query(migration006);
    await db.query(migration006);

    const inserted = await db.query(
        "INSERT INTO usuarios(nombre, correo, rol) VALUES('Auditor Extra', 'auditor.extra@example.test', 'AUDITOR') RETURNING id, rol"
    );
    assert.equal(inserted.rows[0].rol, 'AUDITOR');

    await assert.rejects(
        db.query("INSERT INTO usuarios(nombre, correo, rol) VALUES('Inv', 'inv@example.test', 'SUPERUSER')"),
        /usuarios_rol_check|check constraint/i
    );
});

test('ADMINISTRADOR puede asignar rol AUDITOR vía PUT /api/usuarios/:id y queda auditado', async () => {
    const res = await call(1, `usuarios/${users[3]}`, { rol: 'AUDITOR' }, 'PUT');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.data.rol, 'AUDITOR');

    const audit = (
        await db.query(
            "SELECT accion, entidad, entidad_id, detalle FROM auditoria WHERE accion='USUARIO_ACTUALIZADO' AND entidad='usuarios' AND entidad_id=$1 ORDER BY id DESC LIMIT 1",
            [users[3]]
        )
    ).rows[0];
    assert.ok(audit, 'Debe existir registro en auditoria');
    assert.equal(audit.detalle?.nuevoRol, 'AUDITOR');
    assert.deepEqual(audit.detalle?.campos, ['rol']);

    // Proteger invariante: no degradar el último administrador activo a AUDITOR
    const demoteLastAdmin = await call(1, `usuarios/${users[1]}`, { rol: 'AUDITOR' }, 'PUT');
    assert.equal(demoteLastAdmin.status, 409);
});

test('AUDITOR obtiene 200 en rutas de lectura y reportes permitidos', async () => {
    // Insertar un evento con llave sensible en detalle para validar sanitización
    await db.query(
        "INSERT INTO auditoria(usuario_id, accion, entidad, entidad_id, detalle) VALUES($1, 'EVENTO_TEST_AUDIT', 'usuarios', $1, $2::jsonb)",
        [users[0], JSON.stringify({ nota: 'ok', passwordHash: 'no-exponer', token: 'no-exponer' })]
    );

    const lecturaPermitida = [
        'usuarios/me/perfil',
        'reportes/auditoria',
        'reportes/auditoria?page=1&limit=10&accion=EVENTO_TEST_AUDIT&entidad=usuarios',
        'reportes/web/metricas-globales',
        'reportes/web/dashboard-admin',
        'reportes/admin/generar?tipo=balance-mensual',
        'usuarios',
        'usuarios/buscar?correo=ana',
        `usuarios/${users[0]}`,
        'finanzas/panel',
        'finanzas/carteras',
        'ia/estado',
        'ia/historial',
    ];

    for (const routePath of lecturaPermitida) {
        const res = await call(2, routePath, undefined, 'GET');
        assert.equal(res.status, 200, `Esperaba 200 en GET /api/${routePath}, recibí ${res.status}: ${JSON.stringify(res.body)}`);
    }

    const auditFull = await call(2, 'reportes/auditoria?accion=EVENTO_TEST_AUDIT&entidad=usuarios&page=1&limit=10');
    const payload = auditFull.data;
    assert.ok(payload.resumen.totalEventos >= 2);
    assert.ok(payload.resumen.eventosUltimas24h >= 2);
    assert.ok(payload.resumen.usuariosPorRol.AUDITOR >= 2);
    assert.ok(Array.isArray(payload.resumen.accionesFrecuentes));
    assert.equal(payload.eventos.length, 1);
    assert.equal(payload.eventos[0].accion, 'EVENTO_TEST_AUDIT');
    assert.equal(payload.eventos[0].detalle.nota, 'ok');
    assert.equal(payload.meta.page, 1);
    assert.equal(payload.meta.limit, 10);
    assert.equal(payload.meta.total, 1);

    const serialized = JSON.stringify(auditFull.body);
    assert.ok(!serialized.includes('hash_secreto_'), 'No debe exponer hashes de contraseña');
    assert.ok(!serialized.includes('no-exponer'), 'No debe exponer secretos en detalle');
    assert.ok(!serialized.includes('passwordHash'), 'No debe exponer llave passwordHash');

    // Privacidad / endpoints solo admin en lectura
    assert.equal((await call(2, 'reportes/admin/generar?tipo=top-usuarios')).status, 403);
    assert.equal((await call(2, 'reportes/admin/generar?tipo=balance-mensual&usuarioId=1')).status, 403);
    assert.equal((await call(2, `usuarios/${users[0]}/cuentas`)).status, 403);
    assert.equal((await call(2, 'configuracion/admin')).status, 403);
});

test('USUARIO recibe 403 en GET /api/reportes/auditoria', async () => {
    const res = await call(0, 'reportes/auditoria');
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'FORBIDDEN_ROLE');
});

test('AUDITOR recibe estrictamente 403 en todas las escrituras y no deja recibos en solicitudes', async () => {
    const writes = [
        ['movimientos', 'POST', { tipo: 'INGRESO', monto: 50, cuenta_origen: 'Efectivo', categoria: 'Otros' }],
        ['movimientos/1', 'PUT', { monto: 20 }],
        ['movimientos/1', 'DELETE', undefined],
        ['finanzas/carteras', 'POST', { nombre: 'Prueba Auditor', saldo_inicial: 100 }],
        ['finanzas/carteras', 'POST', { nombre: 'Prueba Idempotencia', saldo_inicial: 100 }, 'auditor_idem_001'],
        ['finanzas/carteras/1', 'PATCH', { nombre: 'Editado' }],
        ['finanzas/presupuestos', 'POST', { mes: '2026-06', limite: 500 }],
        ['finanzas/grupos', 'POST', { nombre: 'Grupo Auditor' }],
        ['usuarios/1', 'PUT', { rol: 'ADMINISTRADOR' }],
        ['usuarios/1', 'DELETE', undefined],
        ['usuarios/me/perfil', 'PUT', { nombre: 'Auditor Editado' }],
        ['configuracion', 'PUT', { nombre_sistema: 'Hackeado' }],
        ['ia/preguntar', 'POST', { pregunta: 'Mis gastos' }],
    ];

    for (const [routePath, method, body, key] of writes) {
        const res = await call(2, routePath, body, method, key);
        assert.equal(
            res.status,
            403,
            `Esperaba 403 en ${method} /api/${routePath}${key ? ' [Idempotency-Key]' : ''}, recibí ${res.status}: ${JSON.stringify(res.body)}`
        );
    }

    const solicitudes = await db.query("SELECT * FROM solicitudes WHERE usuario_id = $1 OR clave = 'auditor_idem_001'", [users[2]]);
    assert.equal(solicitudes.rows.length, 0, 'No deben quedar filas en solicitudes tras rechazo AUDITOR');

    // Ciclo de sesión propio (logout) sigue permitido para AUDITOR
    const logout = await call(2, 'auth/logout', {}, 'POST');
    assert.equal(logout.status, 200);
});
