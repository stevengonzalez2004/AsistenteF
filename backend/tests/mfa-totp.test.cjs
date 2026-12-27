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
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    AI_PROVIDER: 'disabled',
    FX_PROVIDER: 'off',
    APP_MODE: 'test',
});

const db = require('../src/config/db');
const totp = require('../src/utils/totp');
const { mapUsuario } = require('../src/dtos/usuarioDto');

const migration007 = fs.readFileSync(
    path.resolve(__dirname, '../../database/migrations/007_mfa_totp.sql'),
    'utf8'
);

const USER_EMAIL = 'mfa.user@example.test';
const USER_NAME = 'Anthony Prueba';
const USER_PASS = 'Mfa!Sec2026#91';

let server;
let baseUrl;
const state = {};

async function reqJson(routePath, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${routePath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, body: json };
}

before(async () => {
    if (pg && (await db.query("SELECT to_regclass('public.usuarios') AS u")).rows[0].u) {
        throw Error('La base de prueba debe estar vacía.');
    }
    await require('../scripts/init-local').initialize();
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
});

after(async () => {
    server?.close();
    await db.pool.end();
});

test('MFA-01 (RF-01): Utilidad TOTP RFC 6238, Base32, AES-256-GCM y recovery codes de un solo uso', () => {
    // Vector oficial RFC 6238 SHA-1: secreto ASCII "12345678901234567890", T=59s -> 287082 (6 dígitos)
    const rfcSecret = totp.base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    assert.deepEqual(totp.base32Decode(rfcSecret), Buffer.from('12345678901234567890', 'ascii'));
    assert.equal(totp.generateTotp(rfcSecret, { timestampMs: 59 * 1000 }), '287082');

    // Verificación con tolerancia ±1 paso y anti-replay
    const step = totp.getCounter(59 * 1000);
    const codeAtStep = totp.generateTotp(rfcSecret, { step });
    assert.equal(totp.verifyTotp(rfcSecret, codeAtStep, { timestampMs: (59 + 30) * 1000, window: 1 }).valid, true);
    const replay = totp.verifyTotp(rfcSecret, codeAtStep, { timestampMs: 59 * 1000, window: 1, lastStep: step });
    assert.equal(replay.valid, false);
    assert.equal(replay.replayed, true);

    // URI otpauth://
    const secret = totp.generateBase32Secret(20);
    const uri = totp.buildOtpAuthUri(USER_EMAIL, secret);
    assert.ok(uri.startsWith('otpauth://totp/AsistenteFinanciero:'));
    assert.ok(uri.includes(`secret=${secret}`));
    assert.ok(uri.includes('issuer=AsistenteFinanciero'));
    assert.ok(uri.includes('algorithm=SHA1'));
    assert.ok(uri.includes('digits=6'));
    assert.ok(uri.includes('period=30'));

    // Cifrado/descifrado AES-256-GCM y detección de manipulación
    const encrypted = totp.encryptSecret(secret);
    assert.ok(!encrypted.includes(secret));
    assert.equal(totp.decryptSecret(encrypted), secret);
    const parts = encrypted.split(':');
    const tamperedCipher = parts[3].slice(0, -1) + (parts[3].endsWith('A') ? 'B' : 'A');
    assert.throws(() => totp.decryptSecret(`${parts[0]}:${parts[1]}:${parts[2]}:${tamperedCipher}`));

    // Recovery codes formato XXXX-XXXX y consumo único HMAC-SHA256
    const codes = totp.generateRecoveryCodes(8);
    assert.equal(codes.length, 8);
    for (const c of codes) {
        assert.match(c, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }
    const hashesJson = JSON.stringify(totp.hashRecoveryCodes(codes));
    assert.ok(!hashesJson.includes(codes[0]));
    const firstUse = totp.consumeRecoveryCode(hashesJson, codes[0].toLowerCase());
    assert.equal(firstUse.valid, true);
    assert.equal(firstUse.remainingCount, 7);
    const secondUse = totp.consumeRecoveryCode(firstUse.remainingJson, codes[0]);
    assert.equal(secondUse.valid, false);
    assert.equal(secondUse.remainingCount, 7);
});

test('MFA-02 (RF-01): Migración 007 idempotente, flujo registro → login sin MFA → setup → verify-setup → perfil', async () => {
    // Re-ejecutar migración 007 para validar idempotencia
    await db.query(migration007);
    await db.query(migration007);

    // Registro público
    const reg = await reqJson('auth/registro', {
        method: 'POST',
        body: { nombre: USER_NAME, correo: USER_EMAIL, password: USER_PASS, moneda: 'USD' },
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));

    // Confirmar default mfa_enabled = FALSE
    const dbUserBefore = (await db.query('SELECT id, mfa_enabled FROM usuarios WHERE correo=$1', [USER_EMAIL])).rows[0];
    assert.equal(dbUserBefore.mfa_enabled, false);
    state.userId = dbUserBefore.id;

    // Login normal sin MFA
    const login = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: USER_EMAIL, password: USER_PASS },
    });
    assert.equal(login.status, 200);
    assert.ok(login.body.token);
    assert.ok(login.body.refreshToken);
    assert.equal(login.body.usuario.mfa_enabled, false);
    const decoded = jwt.verify(login.body.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    assert.equal(decoded.scope, 'session');
    state.sessionToken = login.body.token;

    // GET /api/auth/perfil y GET /api/usuarios/me/perfil coinciden con mfa_enabled: false
    const p1 = await reqJson('auth/perfil', { token: state.sessionToken });
    const p2 = await reqJson('usuarios/me/perfil', { token: state.sessionToken });
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    assert.equal(p1.body.mfa_enabled, false);
    assert.equal(p2.body.mfa_enabled, false);

    // verify-setup antes de setup -> 400
    const noSetup = await reqJson('auth/mfa/verify-setup', {
        method: 'POST',
        token: state.sessionToken,
        body: { code: '123456' },
    });
    assert.equal(noSetup.status, 400);

    // Setup MFA
    const setup = await reqJson('auth/mfa/setup', { method: 'POST', token: state.sessionToken });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    assert.equal(setup.body.success, true);
    assert.equal(setup.body.issuer, 'AsistenteFinanciero');
    assert.match(setup.body.secret_base32, /^[A-Z2-7]+$/);
    assert.ok(setup.body.otpauth_uri.startsWith('otpauth://totp/AsistenteFinanciero:'));
    state.secret = setup.body.secret_base32;

    // Confirmar secreto cifrado en BD (no en texto plano)
    const rowAfterSetup = (await db.query('SELECT mfa_temp_secret, mfa_enabled FROM usuarios WHERE id=$1', [state.userId])).rows[0];
    assert.equal(rowAfterSetup.mfa_enabled, false);
    assert.ok(rowAfterSetup.mfa_temp_secret.startsWith('v1:'));
    assert.ok(!rowAfterSetup.mfa_temp_secret.includes(state.secret));

    // verify-setup con código TOTP inválido -> 401
    const badVerify = await reqJson('auth/mfa/verify-setup', {
        method: 'POST',
        token: state.sessionToken,
        body: { code: '000000' === totp.generateTotp(state.secret) ? '111111' : '000000' },
    });
    assert.equal(badVerify.status, 401);

    // verify-setup con código TOTP real del paso (actual - 1) dentro de ventana ±1
    const baseStep = totp.getCounter(Date.now());
    const setupCode = totp.generateTotp(state.secret, { step: baseStep - 1 });
    state.setupStep = baseStep - 1;
    state.setupCode = setupCode;

    const okVerify = await reqJson('auth/mfa/verify-setup', {
        method: 'POST',
        token: state.sessionToken,
        body: { code: setupCode },
    });
    assert.equal(okVerify.status, 200, JSON.stringify(okVerify.body));
    assert.equal(okVerify.body.success, true);
    assert.equal(okVerify.body.mfa_enabled, true);
    assert.equal(okVerify.body.recovery_codes.length, 8);
    state.recoveryCodes = okVerify.body.recovery_codes;

    // Re-setup cuando ya está activo -> 409
    const reSetup = await reqJson('auth/mfa/setup', { method: 'POST', token: state.sessionToken });
    assert.equal(reSetup.status, 409);

    // Perfil ahora reporta mfa_enabled: true
    const perfilActivo = await reqJson('auth/perfil', { token: state.sessionToken });
    assert.equal(perfilActivo.status, 200);
    assert.equal(perfilActivo.body.mfa_enabled, true);
});

test('MFA-03 (RNF-01): Login exige mfa_required sin tokens; verify-login valida TOTP y bloquea replay (401)', async () => {
    const challenge = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: USER_EMAIL, password: USER_PASS },
    });
    assert.equal(challenge.status, 200);
    assert.equal(challenge.body.mfa_required, true);
    assert.ok(challenge.body.mfa_token);
    assert.equal(challenge.body.token, undefined);
    assert.equal(challenge.body.refreshToken, undefined);
    assert.deepEqual(challenge.body.usuario, { id: state.userId, correo: USER_EMAIL, rol: 'USUARIO' });

    const decodedChallenge = jwt.verify(challenge.body.mfa_token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    assert.equal(decodedChallenge.scope, 'mfa_pending');
    state.mfaToken = challenge.body.mfa_token;

    // Código inválido -> 401
    const badCode = totp.generateTotp(state.secret, { step: state.setupStep + 10 });
    const badLogin = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: state.mfaToken, code: badCode },
    });
    assert.equal(badLogin.status, 401);

    // Código válido en paso actual (> setupStep) -> 200 con tokens operativos
    const loginStep = totp.getCounter(Date.now());
    const validCode = totp.generateTotp(state.secret, { step: loginStep });
    const okLogin = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: state.mfaToken, code: validCode },
    });
    assert.equal(okLogin.status, 200, JSON.stringify(okLogin.body));
    assert.ok(okLogin.body.token);
    assert.ok(okLogin.body.refreshToken);
    assert.equal(okLogin.body.usuario.mfa_enabled, true);
    assert.equal(okLogin.body.usuario.id, state.userId);
    state.mfaSessionToken = okLogin.body.token;

    // Anti-replay: mismo código y paso rechazados con 401
    const replayRes = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: state.mfaToken, code: validCode },
    });
    assert.equal(replayRes.status, 401);
    assert.equal(replayRes.body.code, 'MFA_INVALID_CODE');

    // Código previo de setup también rechazado por anti-replay
    const oldSetupRes = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: state.mfaToken, code: state.setupCode },
    });
    assert.equal(oldSetupRes.status, 401);
});

test('MFA-04 (RNF-01): Recovery code de un solo uso (200/401) y mfa/disable restaura login normal', async () => {
    const challenge = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: USER_EMAIL, password: USER_PASS },
    });
    assert.equal(challenge.status, 200);
    assert.equal(challenge.body.mfa_required, true);

    const recoveryCode = state.recoveryCodes[0];
    const firstUse = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: challenge.body.mfa_token, code: recoveryCode },
    });
    assert.equal(firstUse.status, 200, JSON.stringify(firstUse.body));
    assert.ok(firstUse.body.token);
    assert.equal(firstUse.body.usuario.mfa_enabled, true);

    // Reutilizar el mismo código de respaldo -> 401
    const secondUse = await reqJson('auth/mfa/verify-login', {
        method: 'POST',
        body: { mfa_token: challenge.body.mfa_token, code: recoveryCode },
    });
    assert.equal(secondUse.status, 401);

    // Disable con contraseña incorrecta -> 401
    const badPassDisable = await reqJson('auth/mfa/disable', {
        method: 'POST',
        token: state.mfaSessionToken,
        body: { password: 'WrongPassword!123', code: state.recoveryCodes[1] },
    });
    assert.equal(badPassDisable.status, 401);

    // Disable con código incorrecto -> 401
    const badCodeDisable = await reqJson('auth/mfa/disable', {
        method: 'POST',
        token: state.mfaSessionToken,
        body: { password: USER_PASS, code: recoveryCode },
    });
    assert.equal(badCodeDisable.status, 401);

    // Disable válido -> 200 sin invalidar la sesión actual (token_version intacto)
    const okDisable = await reqJson('auth/mfa/disable', {
        method: 'POST',
        token: state.mfaSessionToken,
        body: { password: USER_PASS, code: state.recoveryCodes[1] },
    });
    assert.equal(okDisable.status, 200, JSON.stringify(okDisable.body));
    assert.equal(okDisable.body.mfa_enabled, false);

    // Sesión previa sigue vigente
    const stillValid = await reqJson('auth/perfil', { token: state.mfaSessionToken });
    assert.equal(stillValid.status, 200);
    assert.equal(stillValid.body.mfa_enabled, false);

    // Login vuelve a ser normal sin desafío MFA
    const loginAfter = await reqJson('auth/login', {
        method: 'POST',
        body: { correo: USER_EMAIL, password: USER_PASS },
    });
    assert.equal(loginAfter.status, 200);
    assert.equal(loginAfter.body.mfa_required, undefined);
    assert.ok(loginAfter.body.token);
    assert.equal(loginAfter.body.usuario.mfa_enabled, false);
});

test('MFA-05 (RNF-02): mfa_token temporal (scope=mfa_pending) rechazado con 401 en rutas protegidas y refresh; AUDITOR puede gestionar su propio MFA', async () => {
    const mfaPending = jwt.sign(
        { id: state.userId, correo: USER_EMAIL, rol: 'USUARIO', version: 0, scope: 'mfa_pending' },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '5m' }
    );

    const rCarteras = await reqJson('finanzas/carteras', { token: mfaPending });
    assert.equal(rCarteras.status, 401);
    assert.equal(rCarteras.body.code, 'MFA_REQUIRED');

    const rPerfil = await reqJson('usuarios/me/perfil', { token: mfaPending });
    assert.equal(rPerfil.status, 401);
    assert.equal(rPerfil.body.code, 'MFA_REQUIRED');

    const rRefresh = await reqJson('auth/refresh', {
        method: 'POST',
        body: {
            refreshToken: jwt.sign(
                { id: state.userId, version: 0, scope: 'mfa_pending' },
                process.env.REFRESH_JWT_SECRET,
                { algorithm: 'HS256', expiresIn: '5m' }
            ),
        },
    });
    assert.equal(rRefresh.status, 401);
    assert.equal(rRefresh.body.code, 'MFA_REQUIRED');

    // Verificar que un usuario AUDITOR puede iniciar configuración de su propio MFA
    const audRes = (await db.query(
        "INSERT INTO usuarios(nombre, correo, rol) VALUES('Auditor MFA', 'aud.mfa@example.test', 'AUDITOR') RETURNING id, correo, rol, token_version"
    )).rows[0];
    const audToken = jwt.sign(
        { id: audRes.id, correo: audRes.correo, rol: audRes.rol, version: audRes.token_version, scope: 'session' },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '5m' }
    );
    const audSetup = await reqJson('auth/mfa/setup', { method: 'POST', token: audToken });
    assert.equal(audSetup.status, 200);
    assert.equal(audSetup.body.success, true);
    state.audSecret = audSetup.body.secret_base32;
});

test('MFA-06 (RNF-02): Cero exposición de secretos Base32, hashes o códigos en DTOs, perfiles y auditoría', async () => {
    // Verificar usuarioDto nunca expone campos sensibles MFA
    const dto = mapUsuario({
        id: 1,
        nombre: 'Test',
        correo: 't@example.test',
        rol: 'USUARIO',
        moneda: 'USD',
        mfa_enabled: true,
        mfa_secret: 'v1:secret',
        mfa_temp_secret: 'v1:temp',
        mfa_recovery_hashes: '["abc"]',
        mfa_last_step: 12345,
        password_hash: '$2a$10$hash',
    });
    assert.equal(dto.mfa_enabled, true);
    for (const forbidden of ['mfa_secret', 'mfa_temp_secret', 'mfa_recovery_hashes', 'mfa_last_step', 'password_hash']) {
        assert.equal(Object.prototype.hasOwnProperty.call(dto, forbidden), false, `DTO filtró ${forbidden}`);
    }

    // Verificar auditoría contiene todos los eventos MFA esperados sin secretos ni códigos
    const auditRows = (await db.query('SELECT accion, entidad, entidad_id, detalle FROM auditoria ORDER BY id')).rows;
    const actions = new Set(auditRows.map((r) => r.accion));
    for (const required of ['MFA_SETUP_INICIADO', 'MFA_ACTIVADO', 'MFA_CHALLENGE', 'MFA_LOGIN_FALLIDO', 'LOGIN_MFA', 'LOGIN_MFA_RECOVERY', 'MFA_DESACTIVADO']) {
        assert.ok(actions.has(required), `Falta evento de auditoría ${required}`);
    }

    const serializedAudit = JSON.stringify(auditRows);
    const forbiddenValues = [
        state.secret,
        state.audSecret,
        state.setupCode,
        USER_PASS,
        process.env.MFA_ENCRYPTION_KEY,
        process.env.JWT_SECRET,
        ...state.recoveryCodes,
    ];
    for (const secretVal of forbiddenValues) {
        assert.ok(!serializedAudit.includes(secretVal), `Auditoria expuso valor sensible: ${secretVal.slice(0, 4)}...`);
    }
});
