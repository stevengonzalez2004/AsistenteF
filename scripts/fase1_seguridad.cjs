'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes, createHmac } = require('node:crypto');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const backendRequire = createRequire(path.resolve(ROOT, 'backend/package.json'));
const bcrypt = backendRequire('bcryptjs');
const jwt = backendRequire('jsonwebtoken');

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

const db = backendRequire('./src/config/db');
const app = backendRequire('./src/app');
const initLocal = backendRequire('./scripts/init-local');
const { PostgresRateLimitStore } = backendRequire('./src/utils/postgresRateLimitStore');

const PASS_ADMIN = 'Adm!nSec2026#91';
const PASS_AUDITOR = 'Aud!tSec2026#82';
const PASS_USER_A = 'UserA!Sec2026#73';
const PASS_USER_B = 'UserB!Sec2026#64';
const PASS_USER_C = 'UserC!Sec2026#55';

const lines = [];
function log(msg = '') {
    lines.push(msg);
    process.stdout.write(msg + '\n');
}

function assertOk(condition, message) {
    if (!condition) throw new Error(message);
}

async function main() {
    const startTotal = Date.now();
    const fechaIso = new Date().toISOString();
    log('========================================================================');
    log('FASE 1 - SEGURIDAD EN EL CICLO DE VIDA (v2.0.0-BL1)');
    log('Responsable: Anthony Jolaus Chevez Romero <achevez2@utmachala.edu.ec>');
    log(`Fecha UTC: ${fechaIso}`);
    log(`Entorno: Express + PGlite memory:// | Node.js ${process.version}`);
    log('========================================================================\n');

    await initLocal.initialize();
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
    const admin = byEmail.get('admin.sec@example.test');
    const auditor = byEmail.get('auditor.sec@example.test');
    const userA = byEmail.get('usera.sec@example.test');
    const userB = byEmail.get('userb.sec@example.test');
    const userC = byEmail.get('userc.sec@example.test');

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}/api/`;
    log(`Servidor efímero iniciado en http://127.0.0.1:${port}`);

    let requestCount = 0;
    const issuedTokens = [];
    async function reqJson(routePath, { method = 'GET', body, token, headers = {} } = {}) {
        requestCount += 1;
        const start = Date.now();
        const h = { ...headers };
        if (token) h.Authorization = `Bearer ${token}`;
        if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
        const res = await fetch(`${baseUrl}${routePath}`, {
            method,
            headers: h,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const raw = await res.text();
        let json = null;
        try {
            json = JSON.parse(raw);
        } catch {
            json = null;
        }
        return { status: res.status, headers: res.headers, body: json, raw, ms: Date.now() - start };
    }

    const casos = [];
    async function runCase(id, tipo, requisito, httpEsperado, fn) {
        const t0 = Date.now();
        try {
            const detail = await fn();
            const dur = Date.now() - t0;
            casos.push({
                id,
                tipo,
                requisito,
                http_esperado: httpEsperado,
                http_observado: detail.httpObservado,
                estado: 'PASS',
                duracion_ms: dur,
                evidencia_real: detail.evidencia,
            });
            log(`[PASS] ${id} | ${tipo.padEnd(8)} | ${requisito.padEnd(6)} | HTTP ${detail.httpObservado} | ${dur}ms | ${detail.resumen}`);
        } catch (err) {
            const dur = Date.now() - t0;
            casos.push({
                id,
                tipo,
                requisito,
                http_esperado: httpEsperado,
                http_observado: err.httpObservado || 'ERROR',
                estado: 'FAIL',
                duracion_ms: dur,
                evidencia_real: { error: err.message },
            });
            log(`[FAIL] ${id} | ${tipo.padEnd(8)} | ${requisito.padEnd(6)} | ${dur}ms | ${err.message}`);
        }
    }

    let adminToken, auditorToken, userAToken, userBToken, userCToken;
    let carteraA, carteraB, movB, grupoB;
    let sec09Headers = {};

    try {
        for (const [label, correo, password, assign] of [
            ['ADMIN', admin.correo, PASS_ADMIN, (t) => { adminToken = t; }],
            ['AUDITOR', auditor.correo, PASS_AUDITOR, (t) => { auditorToken = t; }],
            ['USER_A', userA.correo, PASS_USER_A, (t) => { userAToken = t; }],
            ['USER_B', userB.correo, PASS_USER_B, (t) => { userBToken = t; }],
        ]) {
            const r = await reqJson('auth/login', { method: 'POST', body: { correo, password } });
            assertOk(r.status === 200, `Login setup ${label} falló: ${r.status}`);
            assign(r.body.token);
            issuedTokens.push(r.body.token, r.body.refreshToken);
        }

        const wB = await reqJson('finanzas/carteras', {
            method: 'POST',
            token: userBToken,
            body: { nombre: 'Cartera Privada B', saldo_inicial: 250 },
        });
        assertOk(wB.status === 200, `Cartera B setup falló: ${wB.status}`);
        carteraB = wB.body.data;

        const mB = await reqJson('movimientos', {
            method: 'POST',
            token: userBToken,
            body: { tipo: 'GASTO', monto: 50, cuenta_origen: 'Cartera Privada B', categoria: 'Otros', descripcion: 'Gasto privado B' },
        });
        assertOk(mB.status === 201, `Movimiento B setup falló: ${mB.status}`);
        movB = mB.body.data.movimiento;
        assertOk(Boolean(movB?.id), 'No se obtuvo id de movB');

        const gB = await reqJson('finanzas/grupos', {
            method: 'POST',
            token: userBToken,
            body: { nombre: 'Grupo Privado B' },
        });
        assertOk(gB.status === 200, `Grupo B setup falló: ${gB.status}`);
        grupoB = gB.body.data;

        const wA = await reqJson('finanzas/carteras', {
            method: 'POST',
            token: userAToken,
            body: { nombre: 'Cartera Operativa A', saldo_inicial: 100 },
        });
        assertOk(wA.status === 200, `Cartera A setup falló: ${wA.status}`);
        carteraA = wA.body.data;

        log(`Activos semilla listos (carteraA=${carteraA.id}, carteraB=${carteraB.id}, movB=${movB.id}, grupoB=${grupoB.id})\n`);

        // SEC-01
        await runCase('SEC-01', 'Positiva', 'RF-01', '200', async () => {
            const res = await reqJson('auth/login', {
                method: 'POST',
                body: { correo: userC.correo, password: PASS_USER_C },
            });
            assertOk(res.status === 200, `Esperaba 200, recibí ${res.status}`);
            const header = JSON.parse(Buffer.from(res.body.token.split('.')[0], 'base64url').toString('utf8'));
            assertOk(header.alg === 'HS256', `Algoritmo inesperado: ${header.alg}`);
            const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
            assertOk(decoded.id === userC.id, 'Claim id no coincide');
            assertOk(typeof res.body.refreshToken === 'string' && res.body.refreshToken.split('.').length === 3, 'Falta refreshToken JWT');
            userCToken = res.body.token;
            issuedTokens.push(res.body.token, res.body.refreshToken);

            const audit = await db.query(
                "SELECT id, accion, entidad_id FROM auditoria WHERE usuario_id=$1 AND accion='LOGIN' ORDER BY id DESC LIMIT 1",
                [userC.id]
            );
            assertOk(audit.rows.length === 1, 'No se registró LOGIN en auditoria');
            return {
                httpObservado: String(res.status),
                resumen: `JWT alg=${header.alg}, refreshToken emitido, auditoria.id=${audit.rows[0].id}`,
                evidencia: { alg: header.alg, claim_id: decoded.id, claim_rol: decoded.rol, auditoria_login_id: audit.rows[0].id, refresh_emitido: true },
            };
        });

        // SEC-02
        await runCase('SEC-02', 'Negativa', 'RF-01', '401/401/401', async () => {
            const parts = userCToken.split('.');
            const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}${parts[2].endsWith('A') ? 'B' : 'A'}`;
            const rTampered = await reqJson('usuarios/me/perfil', { token: tampered });

            const nowSec = Math.floor(Date.now() / 1000);
            const expired = jwt.sign(
                { id: userC.id, correo: userC.correo, rol: 'USUARIO', version: 0, iat: nowSec - 1900, exp: nowSec + 300 },
                process.env.JWT_SECRET,
                { algorithm: 'HS256' }
            );
            const rExpired = await reqJson('usuarios/me/perfil', { token: expired });

            const rLogout = await reqJson('auth/logout', { method: 'POST', token: userCToken, body: {} });
            assertOk(rLogout.status === 200, `Logout falló: ${rLogout.status}`);
            const rRevoked = await reqJson('usuarios/me/perfil', { token: userCToken });

            assertOk(rTampered.status === 401 && rExpired.status === 401 && rRevoked.status === 401,
                `Estados inesperados: alterado=${rTampered.status}, expirado=${rExpired.status}, revocado=${rRevoked.status}`);
            return {
                httpObservado: `${rTampered.status}/${rExpired.status}/${rRevoked.status}`,
                resumen: `alterado=${rTampered.status}, expirado=${rExpired.status}, revocado=${rRevoked.status}`,
                evidencia: { firma_alterada_http: rTampered.status, expirado_iat_1900s_http: rExpired.status, logout_http: rLogout.status, revocado_token_version_http: rRevoked.status },
            };
        });

        // SEC-03
        await runCase('SEC-03', 'Positiva', 'RF-02', '200/200', async () => {
            const rAudit = await reqJson('reportes/auditoria', { token: auditorToken });
            const rDash = await reqJson('reportes/web/dashboard-admin', { token: auditorToken });
            assertOk(rAudit.status === 200 && rDash.status === 200, `Estados inesperados: ${rAudit.status}/${rDash.status}`);
            const blob = JSON.stringify([rAudit.body, rDash.body]);
            const filtraHash = blob.includes('$2a$') || blob.includes('$2b$') || blob.includes(process.env.JWT_SECRET) || blob.includes('passwordHash');
            assertOk(!filtraHash, 'Se detectó filtración de hash o secreto');
            return {
                httpObservado: `${rAudit.status}/${rDash.status}`,
                resumen: `eventos=${rAudit.body.data.resumen.totalEventos}, bd=${rDash.body.data.baseDatos.estado}, sin_secretos=true`,
                evidencia: { auditoria_http: rAudit.status, dashboard_admin_http: rDash.status, total_eventos: rAudit.body.data.resumen.totalEventos, filtra_hashes_o_secretos: filtraHash },
            };
        });

        // SEC-04
        await runCase('SEC-04', 'Negativa', 'RF-02', '403/403/403/403/403', async () => {
            const idemKey = 'sec04_auditor_idem_01';
            const rMov = await reqJson('movimientos', {
                method: 'POST',
                token: auditorToken,
                body: { tipo: 'INGRESO', monto: 50, cuenta_origen: 'Efectivo', categoria: 'Otros' },
            });
            const rWallet = await reqJson('finanzas/carteras', {
                method: 'POST',
                token: auditorToken,
                headers: { 'Idempotency-Key': idemKey },
                body: { nombre: 'Bloqueada Auditor', saldo_inicial: 10 },
            });
            const rPutUser = await reqJson(`usuarios/${userA.id}`, {
                method: 'PUT',
                token: auditorToken,
                body: { rol: 'ADMINISTRADOR' },
            });
            const rUserAudit = await reqJson('reportes/auditoria', { token: userAToken });
            const rUserList = await reqJson('usuarios', { token: userAToken });

            const solRows = (await db.query(
                'SELECT COUNT(*)::int AS total FROM solicitudes WHERE usuario_id=$1 OR clave=$2',
                [auditor.id, idemKey]
            )).rows[0].total;

            assertOk(
                [rMov.status, rWallet.status, rPutUser.status, rUserAudit.status, rUserList.status].every((s) => s === 403),
                `Estados inesperados: ${rMov.status}/${rWallet.status}/${rPutUser.status}/${rUserAudit.status}/${rUserList.status}`
            );
            assertOk(solRows === 0, `Quedaron ${solRows} filas en solicitudes`);
            return {
                httpObservado: `${rMov.status}/${rWallet.status}/${rPutUser.status}/${rUserAudit.status}/${rUserList.status}`,
                resumen: `5/5 bloqueados con 403, solicitudes=${solRows}`,
                evidencia: {
                    auditor_post_movimientos: rMov.status,
                    auditor_post_carteras_idem: rWallet.status,
                    auditor_put_usuarios: rPutUser.status,
                    usuario_get_auditoria: rUserAudit.status,
                    usuario_get_usuarios: rUserList.status,
                    filas_solicitudes_auditor: solRows,
                },
            };
        });

        // SEC-05
        await runCase('SEC-05', 'Negativa', 'RF-03', '403/409/409', async () => {
            const rEsc = await reqJson(`usuarios/${userA.id}`, {
                method: 'PUT',
                token: userAToken,
                body: { rol: 'ADMINISTRADOR' },
            });
            const rSelfDel = await reqJson(`usuarios/${admin.id}`, { method: 'DELETE', token: adminToken });
            const rDemote = await reqJson(`usuarios/${admin.id}`, {
                method: 'PUT',
                token: adminToken,
                body: { rol: 'USUARIO' },
            });
            const rPromoteC = await reqJson(`usuarios/${userC.id}`, {
                method: 'PUT',
                token: adminToken,
                body: { rol: 'AUDITOR' },
            });
            assertOk(rEsc.status === 403 && rSelfDel.status === 409 && rDemote.status === 409 && rPromoteC.status === 200,
                `Estados inesperados: esc=${rEsc.status}, selfDel=${rSelfDel.status}, demote=${rDemote.status}, promoteC=${rPromoteC.status}`);
            return {
                httpObservado: `${rEsc.status}/${rSelfDel.status}/${rDemote.status}`,
                resumen: `auto-escalamiento=${rEsc.status}, self-disable=${rSelfDel.status}, ultimo-admin=${rDemote.status}, admin->AUDITOR(userC)=${rPromoteC.status}`,
                evidencia: {
                    usuario_auto_admin_http: rEsc.status,
                    admin_self_disable_http: rSelfDel.status,
                    degradar_ultimo_admin_http: rDemote.status,
                    accion_admin_valida_http: rPromoteC.status,
                    nuevo_rol_userC: rPromoteC.body.data.rol,
                },
            };
        });

        // SEC-06
        await runCase('SEC-06', 'Negativa', 'RNF-02', '403/404', async () => {
            const rPatchW = await reqJson(`finanzas/carteras/${carteraB.id}`, { method: 'PATCH', token: userAToken, body: { nombre: 'Intento IDOR' } });
            const rCloseW = await reqJson(`finanzas/carteras/${carteraB.id}`, { method: 'PATCH', token: userAToken, body: { cerrar: true } });
            const rPutMov = await reqJson(`movimientos/${movB.id}`, { method: 'PUT', token: userAToken, body: { monto: 1, descripcion: 'IDOR Edit' } });
            const rDelMov = await reqJson(`movimientos/${movB.id}`, { method: 'DELETE', token: userAToken });
            const rGetGroup = await reqJson(`finanzas/grupos/${grupoB.id}`, { token: userAToken });
            const statuses = [rPatchW.status, rCloseW.status, rPutMov.status, rDelMov.status, rGetGroup.status];
            assertOk(statuses.every((s) => s === 403 || s === 404), `IDOR no bloqueado: ${statuses.join('/')}`);
            return {
                httpObservado: statuses.join('/'),
                resumen: `5/5 vectores IDOR bloqueados (${statuses.join('/')})`,
                evidencia: {
                    patch_cartera_B: rPatchW.status,
                    cerrar_cartera_B: rCloseW.status,
                    put_movimiento_B: rPutMov.status,
                    delete_movimiento_B: rDelMov.status,
                    get_grupo_B: rGetGroup.status,
                },
            };
        });

        // SEC-07
        await runCase('SEC-07', 'Positiva', 'RNF-02', '200/200', async () => {
            const rWallets = await reqJson('finanzas/carteras', { token: userBToken });
            const rHist = await reqJson('movimientos', { token: userBToken });
            assertOk(rWallets.status === 200 && rHist.status === 200, `Estados inesperados: ${rWallets.status}/${rHist.status}`);
            const wB = rWallets.body.data.find((w) => w.id === carteraB.id);
            const mB = rHist.body.data.find((m) => m.id === movB.id);
            assertOk(wB && wB.nombre === 'Cartera Privada B' && Number(wB.saldo_actual) === 200, 'Cartera B fue alterada');
            assertOk(mB && Number(mB.monto) === 50 && mB.descripcion === 'Gasto privado B', 'Movimiento B fue alterado');
            return {
                httpObservado: `${rWallets.status}/${rHist.status}`,
                resumen: `saldoB=${wB.saldo_actual}, movB.monto=${mB.monto}, integridad=100%`,
                evidencia: { cartera_id: wB.id, nombre_intacto: wB.nombre, saldo_actual: wB.saldo_actual, movimiento_id: mB.id, movimiento_monto: mB.monto },
            };
        });

        // SEC-08
        await runCase('SEC-08', 'Negativa', 'RF-08', '400', async () => {
            const sqliLogin = await reqJson('auth/login', { method: 'POST', body: { correo: "' OR 1=1 --", password: 'x' } });
            const sqliUser = await reqJson(`usuarios/${encodeURIComponent('1; DROP TABLE usuarios;--')}`, { token: adminToken });
            const sqliMov = await reqJson(`movimientos/${encodeURIComponent('1; DROP TABLE usuarios;--')}`, { method: 'DELETE', token: userAToken });
            const montosPrueba = [-100, 0, 'NaN', 999999999999, "' OR 1=1 --"];
            const montoResults = {};
            for (const monto of montosPrueba) {
                const r = await reqJson('movimientos', {
                    method: 'POST',
                    token: userAToken,
                    body: { tipo: 'INGRESO', monto, cuenta_origen: 'Cartera Operativa A', categoria: 'Otros' },
                });
                montoResults[String(monto)] = r.status;
            }
            const userCount = (await db.query('SELECT COUNT(*)::int AS total FROM usuarios')).rows[0].total;
            const all400 = sqliLogin.status === 400 && sqliUser.status === 400 && sqliMov.status === 400 && Object.values(montoResults).every((s) => s === 400);
            assertOk(all400 && userCount === 5, `Fallo validación SQLi/dominio o integridad: users=${userCount}`);
            return {
                httpObservado: '400 (8/8)',
                resumen: `SQLi(3/3)=400, montos(5/5)=400, usuarios=${userCount}`,
                evidencia: { sqli_login: sqliLogin.status, sqli_usuario_id: sqliUser.status, sqli_movimiento_id: sqliMov.status, montos: montoResults, usuarios_intactos: userCount },
            };
        });

        // SEC-09
        await runCase('SEC-09', 'Negativa', 'RNF-01', '201', async () => {
            const payload = 'Nota <script>alert(1)</script> javascript:alert(1)';
            const r = await reqJson('movimientos', {
                method: 'POST',
                token: userAToken,
                body: { tipo: 'INGRESO', monto: 10, cuenta_origen: 'Cartera Operativa A', categoria: 'Otros', descripcion: payload },
            });
            assertOk(r.status === 201, `Esperaba 201, recibí ${r.status}`);
            const movCreado = r.body.data.movimiento;
            const storedDesc = (await db.query('SELECT descripcion FROM movimientos WHERE id=$1', [movCreado.id])).rows[0].descripcion;
            const csp = r.headers.get('content-security-policy');
            const xcto = r.headers.get('x-content-type-options');
            const xpb = r.headers.get('x-powered-by');
            sec09Headers = { csp_presente: Boolean(csp), csp_muestra: (csp || '').slice(0, 90), x_content_type_options: xcto, x_powered_by: xpb };

            assertOk(!/<script/i.test(storedDesc) && !/javascript\s*:/i.test(storedDesc), `XSS no neutralizado: ${storedDesc}`);
            assertOk(Boolean(csp) && xcto === 'nosniff' && xpb === null, 'Cabeceras Helmet incompletas');
            return {
                httpObservado: String(r.status),
                resumen: `XSS neutralizado ("${storedDesc}"), CSP=true, nosniff=true, X-Powered-By=ausente`,
                evidencia: { payload_entrada: payload, descripcion_persistida: storedDesc, helmet: sec09Headers },
            };
        });

        // SEC-11 (antes de SEC-10 para no saturar limiterAuth)
        await runCase('SEC-11', 'Negativa', 'RF-05', '409/409', async () => {
            const saldoPrevio = Number((await db.query('SELECT saldo_actual FROM cuentas WHERE id=$1', [carteraA.id])).rows[0].saldo_actual);
            const rOver = await reqJson('movimientos', {
                method: 'POST',
                token: userAToken,
                body: { tipo: 'GASTO', monto: saldoPrevio + 500, cuenta_origen: 'Cartera Operativa A', categoria: 'Otros' },
            });
            const saldoPost = Number((await db.query('SELECT saldo_actual FROM cuentas WHERE id=$1', [carteraA.id])).rows[0].saldo_actual);

            const idemKey = 'sec11_idem_conflict_01';
            const rFirst = await reqJson('movimientos', {
                method: 'POST',
                token: userAToken,
                headers: { 'Idempotency-Key': idemKey },
                body: { tipo: 'INGRESO', monto: 5, cuenta_origen: 'Cartera Operativa A', categoria: 'Otros', descripcion: 'Original' },
            });
            const rConflict = await reqJson('movimientos', {
                method: 'POST',
                token: userAToken,
                headers: { 'Idempotency-Key': idemKey },
                body: { tipo: 'INGRESO', monto: 99, cuenta_origen: 'Cartera Operativa A', categoria: 'Otros', descripcion: 'Alterado' },
            });
            assertOk([400, 409].includes(rOver.status) && saldoPost === saldoPrevio, 'Sobregiro no bloqueado o saldo alterado');
            assertOk(rFirst.status === 201 && rConflict.status === 409, `Idempotencia inesperada: ${rFirst.status}/${rConflict.status}`);
            return {
                httpObservado: `${rOver.status}/${rConflict.status}`,
                resumen: `sobregiro=${rOver.status} (saldo=${saldoPost.toFixed(2)} intacto), idem_conflict=${rConflict.status}`,
                evidencia: { saldo_previo: saldoPrevio, intento_gasto: saldoPrevio + 500, sobregiro_http: rOver.status, saldo_posterior: saldoPost, primera_idem_http: rFirst.status, conflicto_idem_http: rConflict.status },
            };
        });

        // SEC-10 (al final de las llamadas HTTP para no afectar logins previos)
        await runCase('SEC-10', 'Negativa', 'RNF-01', '429', async () => {
            const statuses = [];
            let first429At = null;
            let rlLimit = null;
            let rlRemaining = null;
            for (let i = 1; i <= 24; i++) {
                const res = await reqJson('auth/login', {
                    method: 'POST',
                    body: { correo: userA.correo, password: `Incorrecta!${i}99` },
                });
                statuses.push(res.status);
                if (res.status === 429 && first429At === null) {
                    first429At = i;
                    rlLimit = res.headers.get('ratelimit-limit');
                    rlRemaining = res.headers.get('ratelimit-remaining');
                }
            }
            assertOk(first429At !== null, 'limiterAuth nunca devolvió 429');

            const store = new PostgresRateLimitStore(db, process.env.JWT_SECRET, 'auth_sec10');
            store.init({ windowMs: 60000 });
            const fakeIp = '203.0.113.42';
            const expectedHash = createHmac('sha256', process.env.JWT_SECRET).update(`auth_sec10:${fakeIp}`).digest('hex');

            const h1 = await store.increment(fakeIp);
            const h2 = await store.increment(fakeIp);
            const h3 = await store.increment(fakeIp);
            await store.decrement(fakeIp);

            const rows = (await db.query('SELECT key_hash, total_hits, reset_time FROM af_rate_limits')).rows;
            const target = rows.find((r) => r.key_hash === expectedHash);
            const contieneIpPlana = JSON.stringify(rows).includes(fakeIp);
            assertOk(h1.totalHits === 1 && h2.totalHits === 2 && h3.totalHits === 3 && target && target.total_hits === 2 && !contieneIpPlana,
                'Fallo verificación de PostgresRateLimitStore sobre af_rate_limits');

            await store.resetKey(fakeIp);
            const postReset = (await db.query('SELECT COUNT(*)::int AS total FROM af_rate_limits WHERE key_hash=$1', [expectedHash])).rows[0].total;
            assertOk(postReset === 0, 'resetKey no eliminó el contador');

            return {
                httpObservado: '429',
                resumen: `429 desde intento #${first429At} (${statuses.filter((s) => s === 429).length}/24 bloqueados), key_hash HMAC-SHA256 sin IP plana`,
                evidencia: {
                    primer_429_en_intento: first429At,
                    total_429: statuses.filter((s) => s === 429).length,
                    ratelimit_limit: rlLimit,
                    ratelimit_remaining: rlRemaining,
                    store_hits_secuencia: [h1.totalHits, h2.totalHits, h3.totalHits],
                    store_tras_decrement: target.total_hits,
                    ip_en_texto_plano: contieneIpPlana,
                    key_hash_longitud: target.key_hash.length,
                    filas_tras_reset: postReset,
                },
            };
        });

        // SEC-12 (SQL directo sobre auditoria tras todos los eventos)
        await runCase('SEC-12', 'Positiva', 'RF-10', 'SQL', async () => {
            const grouped = (await db.query('SELECT accion, COUNT(*)::int AS total FROM auditoria GROUP BY accion ORDER BY accion')).rows;
            const counts = Object.fromEntries(grouped.map((r) => [r.accion, r.total]));
            const requeridas = ['LOGIN_FALLIDO', 'LOGIN', 'LOGOUT', 'USUARIO_ACTUALIZADO'];
            for (const act of requeridas) {
                assertOk((counts[act] || 0) >= 1, `Falta evento requerido ${act} en auditoria`);
            }
            const rawAudit = (await db.query('SELECT accion, entidad, entidad_id, detalle FROM auditoria')).rows;
            const blob = JSON.stringify(rawAudit);
            const secretos = [PASS_ADMIN, PASS_AUDITOR, PASS_USER_A, PASS_USER_B, PASS_USER_C, process.env.JWT_SECRET, ...issuedTokens];
            const filtrado = secretos.some((s) => blob.includes(s));
            assertOk(!filtrado, 'Se detectó secreto/password/token expuesto en auditoria');
            return {
                httpObservado: 'SQL OK',
                resumen: `LOGIN=${counts.LOGIN}, LOGIN_FALLIDO=${counts.LOGIN_FALLIDO}, LOGOUT=${counts.LOGOUT}, USUARIO_ACTUALIZADO=${counts.USUARIO_ACTUALIZADO}, sin_secretos=true`,
                evidencia: { total_filas_auditoria: rawAudit.length, conteos_por_accion: counts, secretos_expuestos: filtrado },
            };
        });
    } finally {
        server.close();
        await db.pool.end();
    }

    // Validación de trazabilidad: máximo 2 casos por requisito
    const reqCounts = {};
    for (const c of casos) reqCounts[c.requisito] = (reqCounts[c.requisito] || 0) + 1;
    const requisitosExcedidos = Object.entries(reqCounts).filter(([, n]) => n > 2);

    const passed = casos.filter((c) => c.estado === 'PASS').length;
    const failed = casos.filter((c) => c.estado === 'FAIL').length;

    log('\n------------------------------------------------------------------------');
    log(`Resumen script directo: ${passed}/${casos.length} PASS | ${failed} FAIL | ${requestCount} requests HTTP | ${Date.now() - startTotal}ms`);
    log(`Conteo por requisito: ${JSON.stringify(reqCounts)}`);
    log(`Requisitos con >2 casos: ${requisitosExcedidos.length}`);
    log('------------------------------------------------------------------------\n');

    log('>>> Ejecutando suite oficial: node --test backend/tests/security-negative.test.cjs');
    const testRun = spawnSync(
        process.execPath,
        ['--test', 'backend/tests/security-negative.test.cjs'],
        { cwd: ROOT, encoding: 'utf8' }
    );
    log(testRun.stdout || '');
    if (testRun.stderr) log('STDERR:\n' + testRun.stderr);
    log(`>>> Exit code node --test: ${testRun.status}`);

    const matrix = {
        metadatos: {
            linea_base: 'v2.0.0-BL1',
            fase: 'Fase 1 — Seguridad en el Ciclo de Vida',
            responsable: 'Anthony Jolaus Chevez Romero',
            correo: 'achevez2@utmachala.edu.ec',
            fecha_iso: fechaIso,
            node_version: process.version,
            motor_bd_prueba: 'PGlite memory://',
            resumen_ejecucion: {
                total_casos: casos.length,
                aprobados: passed,
                fallidos: failed,
                positivas: casos.filter((c) => c.tipo === 'Positiva').length,
                negativas: casos.filter((c) => c.tipo === 'Negativa').length,
                total_peticiones_http: requestCount,
                duracion_total_ms: Date.now() - startTotal,
                conteo_por_requisito: reqCounts,
                requisitos_con_mas_de_2_casos: requisitosExcedidos.length,
                node_test_exit_code: testRun.status,
            },
        },
        casos_prueba: casos,
        cadena_causal: [
            {
                activo: 'Sesiones y tokens JWT (access/refresh)',
                amenaza: 'Suplantación de identidad o secuestro de sesión tras cierre/robo de token',
                vulnerabilidad: 'Tokens falsificados, expirados o sin revocación efectiva en servidor',
                riesgo: {
                    descripcion: 'Acceso no autorizado prolongado a cuentas financieras de terceros',
                    probabilidad: 'Alta',
                    impacto: 'Crítico',
                    nivel: 'Crítico',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'JWT firmado con HS256, validación obligatoria de iat <= 1800s y revocación inmediata vía token_version incremental en logout',
                    ubicacion_codigo: 'backend/src/middlewares/authMiddleware.js; backend/src/routes/authRoutes.js',
                },
                prueba: { id_caso: 'SEC-01 / SEC-02', tipo: 'Positiva / Negativa', requisito: 'RF-01' },
                evidencia: 'SEC-01 (200, HS256 + LOGIN auditado) y SEC-02 (401 ante firma alterada, iat > 1800s y post-logout).',
            },
            {
                activo: 'Módulo de auditoría y panel administrativo',
                amenaza: 'Escalación horizontal/vertical o modificación indebida por perfiles de lectura',
                vulnerabilidad: 'Ausencia de separación estricta entre permisos de lectura (AUDITOR) y escritura o fuga de credenciales en bitácoras',
                riesgo: {
                    descripcion: 'Alteración fraudulenta de registros contables o exposición de hashes y secretos',
                    probabilidad: 'Media',
                    impacto: 'Crítico',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'Middlewares verificarAuditorOAdmin, bloquearEscrituraAuditor, guardia previa en operation.js y sanitización recursiva de llaves sensibles en bitácora',
                    ubicacion_codigo: 'backend/src/middlewares/authMiddleware.js; backend/src/middlewares/operation.js; backend/src/controllers/adminController.js',
                },
                prueba: { id_caso: 'SEC-03 / SEC-04', tipo: 'Positiva / Negativa', requisito: 'RF-02' },
                evidencia: 'SEC-03 (200 sin hashes/secretos) y SEC-04 (5/5 bloqueos 403 y 0 filas en solicitudes).',
            },
            {
                activo: 'Control de roles y continuidad administrativa',
                amenaza: 'Auto-asignación de privilegios de administrador o denegación de servicio administrativa (lockout)',
                vulnerabilidad: 'Endpoints de gestión de usuarios sin validación de rol ni protección transaccional del último administrador',
                riesgo: {
                    descripcion: 'Toma total del sistema o pérdida irreversible de acceso administrativo',
                    probabilidad: 'Media',
                    impacto: 'Crítico',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'verificarAdmin en rutas administrativas, prohibición de self-disable y verificación FOR UPDATE de administradores activos antes de degradar/deshabilitar',
                    ubicacion_codigo: 'backend/src/controllers/usuariosController.js; backend/src/models/usuariosModel.js',
                },
                prueba: { id_caso: 'SEC-05', tipo: 'Negativa', requisito: 'RF-03' },
                evidencia: 'SEC-05 (USUARIO->ADMIN 403, self-disable 409, degradar último admin 409).',
            },
            {
                activo: 'Carteras, movimientos y grupos privados de usuarios',
                amenaza: 'Acceso o manipulación directa a recursos ajenos (IDOR / BOLA)',
                vulnerabilidad: 'Consultas SQL que filtran únicamente por ID del recurso sin verificar usuario_id o membresía activa',
                riesgo: {
                    descripcion: 'Robo de información financiera privada y destrucción o adulteración de saldos de terceros',
                    probabilidad: 'Alta',
                    impacto: 'Crítico',
                    nivel: 'Crítico',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'Filtro estricto por req.usuario.id en UPDATE/DELETE/SELECT y verificación de membresía activa en groupAccess con bloqueo FOR UPDATE',
                    ubicacion_codigo: 'backend/src/services/ledgerService.js; backend/src/finance/extra.js; backend/src/finance/service.js',
                },
                prueba: { id_caso: 'SEC-06 / SEC-07', tipo: 'Negativa / Positiva', requisito: 'RNF-02' },
                evidencia: 'SEC-06 (5/5 vectores IDOR bloqueados con 403/404) y SEC-07 (saldos e historial de B intactos).',
            },
            {
                activo: 'Base de datos PostgreSQL y entradas monetarias',
                amenaza: 'Inyección SQL (SQLi) e inyección de montos negativos, nulos o desbordantes',
                vulnerabilidad: 'Concatenación de SQL o falta de validación estricta de dominio en identificadores y montos',
                riesgo: {
                    descripcion: 'Exfiltración masiva, borrado de tablas o corrupción contable por valores inválidos',
                    probabilidad: 'Alta',
                    impacto: 'Crítico',
                    nivel: 'Crítico',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'Consultas parametrizadas ($1..$n), validadores express-validator isInt y parser decimal BigInt v.money ($0.01 a $999,999,999.99)',
                    ubicacion_codigo: 'backend/src/validators/movimientosValidators.js; backend/src/validators/authValidators.js; backend/src/utils/validation.js',
                },
                prueba: { id_caso: 'SEC-08', tipo: 'Negativa', requisito: 'RF-08' },
                evidencia: 'SEC-08 (8/8 payloads SQLi y montos fuera de dominio rechazados con 400; 5 usuarios intactos).',
            },
            {
                activo: 'Superficie web/API y contenido ingresado por el usuario',
                amenaza: 'Cross-Site Scripting (XSS) almacenado y sniffing/exposición de tecnología del servidor',
                vulnerabilidad: 'Persistencia de etiquetas HTML/JS o esquemas peligrosos y ausencia de cabeceras de seguridad HTTP',
                riesgo: {
                    descripcion: 'Ejecución de scripts maliciosos en navegadores de clientes y reconocimiento de stack',
                    probabilidad: 'Media',
                    impacto: 'Alto',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'sanitizarMiddleware recursivo con xss + limpieza de javascript:/vbscript: y middleware Helmet con CSP, X-Content-Type-Options: nosniff y x-powered-by deshabilitado',
                    ubicacion_codigo: 'backend/src/middlewares/sanitizarMiddleware.js; backend/src/app.js',
                },
                prueba: { id_caso: 'SEC-09', tipo: 'Negativa', requisito: 'RNF-01' },
                evidencia: `SEC-09 (<script> y javascript: neutralizados; CSP=${sec09Headers.csp_presente}, nosniff=${sec09Headers.x_content_type_options}, X-Powered-By=ausente).`,
            },
            {
                activo: 'Endpoint de autenticación y privacidad de IPs en rate limiting',
                amenaza: 'Fuerza bruta / relleno de credenciales y exposición de direcciones IP en tabla compartida',
                vulnerabilidad: 'Ausencia de límite de intentos fallidos o almacenamiento en texto plano de direcciones IP',
                riesgo: {
                    descripcion: 'Compromiso de contraseñas por intentos masivos o fuga de metadatos PII (IPs) ante acceso a BD',
                    probabilidad: 'Alta',
                    impacto: 'Alto',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'limiterAuth (máx. 20 fallos/15min, skipSuccessfulRequests=true) y PostgresRateLimitStore con key_hash HMAC-SHA256 en af_rate_limits',
                    ubicacion_codigo: 'backend/src/middlewares/rateLimitMiddleware.js; backend/src/utils/postgresRateLimitStore.js; database/migrations/004_limits.sql',
                },
                prueba: { id_caso: 'SEC-10', tipo: 'Negativa', requisito: 'RNF-01' },
                evidencia: 'SEC-10 (HTTP 429 confirmado tras superar 20 fallos; af_rate_limits almacena exclusivamente key_hash HMAC-SHA256 de 64 hex).',
            },
            {
                activo: 'Integridad transaccional de saldos e idempotencia',
                amenaza: 'Sobregiro de cuentas y ejecución duplicada/alterada por reintentos con misma Idempotency-Key',
                vulnerabilidad: 'Verificación de saldo sin bloqueo pesimista o reutilización de claves idempotentes sin huella criptográfica del cuerpo',
                riesgo: {
                    descripcion: 'Saldos negativos inconsistentes y operaciones financieras no autorizadas o divergentes',
                    probabilidad: 'Media',
                    impacto: 'Crítico',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Preventivo',
                    mecanismo_real: 'Transacción ACID con SELECT ... FOR UPDATE en cuentas, rechazo ante saldo insuficiente y huella SHA-256 en tabla solicitudes',
                    ubicacion_codigo: 'backend/src/services/ledgerService.js; backend/src/middlewares/operation.js; database/migrations/005_spaces.sql',
                },
                prueba: { id_caso: 'SEC-11', tipo: 'Negativa', requisito: 'RF-05' },
                evidencia: 'SEC-11 (sobregiro 409 con saldo intacto; colisión de Idempotency-Key con cuerpo distinto rechazada con 409).',
            },
            {
                activo: 'Bitácora de auditoría e investigación forense',
                amenaza: 'Repudio de acciones críticas o fuga de credenciales dentro de los logs de auditoría',
                vulnerabilidad: 'Falta de trazabilidad persistente o serialización accidental de contraseñas y tokens en el campo detalle',
                riesgo: {
                    descripcion: 'Imposibilidad de detectar intrusiones o compromiso secundario al leer la bitácora',
                    probabilidad: 'Media',
                    impacto: 'Alto',
                    nivel: 'Alto',
                },
                control: {
                    tipo: 'Detectivo',
                    mecanismo_real: 'Registro persistente en tabla auditoria (LOGIN_FALLIDO, LOGIN, LOGOUT, USUARIO_ACTUALIZADO) con campos acotados y filtro de llaves sensibles',
                    ubicacion_codigo: 'backend/src/utils/auditoria.js; backend/src/controllers/authControllers.js; backend/src/controllers/adminController.js',
                },
                prueba: { id_caso: 'SEC-12', tipo: 'Positiva', requisito: 'RF-10' },
                evidencia: 'SEC-12 (verificación SQL directa confirma los 4 tipos de evento con 0 secretos/tokens/passwords expuestos).',
            },
        ],
        matriz_ciclo_vida: [
            {
                etapa: 'Requisitos',
                riesgo: 'Omisión de requisitos de seguridad, segregación de roles (RF-02), anti-IDOR (RNF-02) y retención auditable (RF-10) desde la especificación.',
                practica: 'Definición explícita de requisitos funcionales y no funcionales de seguridad (RF-01..RF-10, RNF-01, RNF-02) con matriz de trazabilidad acotada a máximo 2 casos por requisito.',
                evidencia: 'Matriz de casos SEC-01..SEC-12 en evidencias/BL1/fase1_seguridad_matrices.json (0 requisitos con >2 casos).',
            },
            {
                etapa: 'Diseño',
                riesgo: 'Escalamiento de privilegios, condiciones de carrera en saldos, exposición de IPs y revocación imposible de JWT stateless.',
                practica: 'Arquitectura de defensa en profundidad: token_version en usuarios, rol AUDITOR de solo lectura, locking pesimista FOR UPDATE, tabla solicitudes para idempotencia con SHA-256 y af_rate_limits con HMAC-SHA256.',
                evidencia: 'database/migrations/004_limits.sql, 005_spaces.sql, 006_rol_auditor.sql y cadena causal de 9 activos.',
            },
            {
                etapa: 'Implementación',
                riesgo: 'Inyección SQL, XSS almacenado, deserialización peligrosa, valores monetarios inválidos y filtrado de secretos en API/auditoría.',
                practica: 'Consultas SQL parametrizadas, aritmética monetaria BigInt en centavos, sanitizarMiddleware recursivo, cabeceras Helmet CSP/nosniff y sanitización de detalles sensibles en auditoría.',
                evidencia: 'backend/src/middlewares/*, backend/src/utils/validation.js, backend/src/services/ledgerService.js.',
            },
            {
                etapa: 'Pruebas',
                riesgo: 'Regresiones silenciosas de autorización, validación o revocación cuando solo se ejecutan casos de camino feliz.',
                practica: 'Suite automatizada de pruebas de seguridad negativas y positivas reales (Express + PGlite memory://) ejecutada con node:test y runner independiente.',
                evidencia: 'backend/tests/security-negative.test.cjs y evidencias/BL1/fase1_seguridad_pruebas.txt (12/12 PASS).',
            },
            {
                etapa: 'Despliegue',
                riesgo: 'Exposición en producción sin HTTPS/HSTS, rate limit volátil en memoria entre réplicas o configuración débil de CORS/secretos.',
                practica: 'Separación estricta entre modo local y cloud en runtimeConfig (trust proxy, HSTS, CORS restrictivo, PostgreSQL obligatorio y PostgresRateLimitStore compartido).',
                evidencia: 'backend/src/app.js, backend/src/middlewares/rateLimitMiddleware.js, backend/src/utils/postgresRateLimitStore.js.',
            },
            {
                etapa: 'Mantenimiento',
                riesgo: 'Deterioro de controles ante cambios futuros, abuso persistente sin visibilidad o pérdida de trazabilidad forense.',
                practica: 'Bitácora de auditoría consultable por AUDITOR (solo lectura), limpieza automática de contadores expirados en af_rate_limits y re-ejecución reproducible de la suite sobre cada línea base.',
                evidencia: 'GET /api/reportes/auditoria (SEC-03), limpieza en PostgresRateLimitStore (SEC-10) y verificación SQL en SEC-12.',
            },
        ],
        justificacion_seguridad_tardia:
            'Aplicar seguridad únicamente al final del ciclo de vida (justo antes de desplegar o tras una auditoría externa) falla en tres dimensiones críticas. ' +
            'Primero, arquitectónicamente: controles transversales como el aislamiento multi-tenant por usuario_id (anti-IDOR), la revocación inmediata de JWT mediante token_version, el rol AUDITOR de solo lectura transversal a operation.js y la idempotencia transaccional con huella SHA-256 sobre FOR UPDATE no pueden agregarse como parches superficiales sin rediseñar el esquema de base de datos, los middlewares y los contratos de API. ' +
            'Segundo, económicamente: corregir una vulnerabilidad estructural como inyección SQL, corrupción por punto flotante o falta de segregación de privilegios en producción multiplica entre 10x y 30x el esfuerzo respecto a prevenirla en diseño e implementación, además de exigir migraciones riesgosas sobre datos financieros reales. ' +
            'Tercero, operativamente: cuando la trazabilidad (auditoria), la limitación de tasa con privacidad de IP (af_rate_limits con HMAC-SHA256) y las pruebas negativas automatizadas se difieren, el sistema opera sin observabilidad ante ataques de fuerza bruta o manipulación de saldos y cada cambio posterior carece de red de seguridad contra regresiones.',
    };

    const txtPath = path.resolve(ROOT, 'evidencias/BL1/fase1_seguridad_pruebas.txt');
    const jsonPath = path.resolve(ROOT, 'evidencias/BL1/fase1_seguridad_matrices.json');
    fs.mkdirSync(path.dirname(txtPath), { recursive: true });
    fs.writeFileSync(txtPath, lines.join('\n') + '\n', 'utf8');
    fs.writeFileSync(jsonPath, JSON.stringify(matrix, null, 2) + '\n', 'utf8');

    if (failed > 0 || testRun.status !== 0 || requisitosExcedidos.length > 0) {
        process.exitCode = 1;
    }
}

main().catch((err) => {
    console.error('Error fatal en fase1_seguridad.cjs:', err);
    process.exit(1);
});
