'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

const pg = process.env.TEST_CLUSTER_URL;
if (pg && !/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/af_test$/.test(pg)) {
    throw Error('Solo se admite el clúster de prueba local.');
}

const MAIL_ENV_KEYS = [
    'BREVO_API_KEY',
    'MAIL_FROM',
    'MAIL_FROM_NAME',
    'BREVO_SENDER_EMAIL',
    'SMTP_ENABLED',
    'SMTP_FROM',
];

const FAKE_BREVO_KEY = 'xkeysib-test-secret-no-leak-999';
const FAKE_MAIL_FROM = 'noreply@asistentef.test';
const FAKE_MAIL_NAME = 'Asistente Financiero';
const GENERIC_MSG = 'Si el correo está registrado, recibirás un código de recuperación en unos minutos.';

Object.assign(process.env, {
    DB_ENGINE: pg ? 'postgres' : 'pglite',
    DATABASE_URL: pg || '',
    PGLITE_DATA_DIR: 'memory://',
    JWT_SECRET: randomBytes(48).toString('hex'),
    REFRESH_JWT_SECRET: randomBytes(48).toString('hex'),
    AI_PROVIDER: 'disabled',
    FX_PROVIDER: 'off',
    GOOGLE_ENABLED: 'false',
    APP_MODE: 'test',
    SMTP_ENABLED: 'false',
    BREVO_API_KEY: '',
    MAIL_FROM: '',
    MAIL_FROM_NAME: '',
    BREVO_SENDER_EMAIL: '',
    SMTP_FROM: '',
});

const db = require('../src/config/db');
const authService = require('../src/services/authService');

const realFetch = global.fetch;
const originalEnv = Object.fromEntries(MAIL_ENV_KEYS.map((k) => [k, process.env[k]]));

let server;
let baseUrl;
let activeEmail = 'brevo.activo@example.test';
let deletedEmail = 'brevo.eliminado@example.test';
let activeUserId;
let initialPass = 'ClaveSegura!2026#1';
let newPass = 'NuevaClave!2026#9';
let activeToken;

let brevoCalls = [];
let brevoMockHandler = async () => new Response(JSON.stringify({ messageId: '<mock@brevo.test>' }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
});

function restoreMailEnv() {
    for (const k of MAIL_ENV_KEYS) {
        if (originalEnv[k] === undefined) delete process.env[k];
        else process.env[k] = originalEnv[k];
    }
}

async function reqJson(routePath, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await realFetch(`${baseUrl}${routePath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, body: json, raw: text };
}

before(async () => {
    if (pg && (await db.query("SELECT to_regclass('public.usuarios') AS u")).rows[0].u) {
        throw Error('La base de prueba debe estar vacía.');
    }
    global.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : input.url);
        if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
        brevoCalls.push({ url, init });
        return brevoMockHandler(url, init);
    };

    await require('../scripts/init-local').initialize();
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    const r1 = await reqJson('/auth/registro', {
        method: 'POST',
        body: { nombre: 'Usuario Brevo', correo: activeEmail, password: initialPass },
    });
    assert.equal(r1.status, 201, r1.raw);

    const r2 = await reqJson('/auth/registro', {
        method: 'POST',
        body: { nombre: 'Usuario Eliminado', correo: deletedEmail, password: initialPass },
    });
    assert.equal(r2.status, 201, r2.raw);

    activeUserId = (await db.query('SELECT id FROM usuarios WHERE lower(correo)=lower($1)', [activeEmail])).rows[0].id;
    await db.query('UPDATE usuarios SET deleted_at=NOW() WHERE lower(correo)=lower($1)', [deletedEmail]);

    const login = await reqJson('/auth/login', {
        method: 'POST',
        body: { correo: activeEmail, password: initialPass },
    });
    assert.equal(login.status, 200, login.raw);
    activeToken = login.body.token;
});

after(async () => {
    global.fetch = realFetch;
    restoreMailEnv();
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
});

test('Sin BREVO_API_KEY ni SMTP_ENABLED=true responde 503 sin invocar Brevo', async () => {
    brevoCalls = [];
    process.env.BREVO_API_KEY = '';
    process.env.MAIL_FROM = '';
    process.env.SMTP_ENABLED = 'false';

    try {
        assert.equal(authService.isMailConfigured(), false);
        for (const correo of [activeEmail, 'noexiste@asistentef.test']) {
            const res = await reqJson('/auth/recuperar-password', {
                method: 'POST',
                body: { correo },
            });
            assert.equal(res.status, 503);
            assert.match(res.body.message, /administrador/i);
        }
        assert.equal(brevoCalls.length, 0);
    } finally {
        restoreMailEnv();
    }
});

test('Brevo HTTPS envia correo solo a usuarios activos, preserva anti-enumeracion y completa cambio de clave', async () => {
    brevoCalls = [];
    brevoMockHandler = async () => new Response(JSON.stringify({ messageId: '<ok-1@brevo.test>' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
    });

    process.env.BREVO_API_KEY = FAKE_BREVO_KEY;
    process.env.MAIL_FROM = FAKE_MAIL_FROM;
    process.env.MAIL_FROM_NAME = FAKE_MAIL_NAME;
    process.env.SMTP_ENABLED = 'false';

    try {
        assert.equal(authService.isMailConfigured(), true);

        // Correo inexistente y usuario eliminado: respuesta genérica 200, cero llamadas externas
        for (const correo of ['nadie@asistentef.test', deletedEmail]) {
            const r = await reqJson('/auth/recuperar-password', {
                method: 'POST',
                body: { correo },
            });
            assert.equal(r.status, 200, r.raw);
            assert.equal(r.body.message, GENERIC_MSG);
        }
        assert.equal(brevoCalls.length, 0);

        // Usuario existente activo: dispara exactamente 1 POST a Brevo
        const beforeVersion = (await db.query('SELECT token_version FROM usuarios WHERE id=$1', [activeUserId])).rows[0].token_version;
        const reqRes = await reqJson('/auth/recuperar-password', {
            method: 'POST',
            body: { correo: activeEmail },
        });
        assert.equal(reqRes.status, 200, reqRes.raw);
        assert.equal(reqRes.body.message, GENERIC_MSG);
        assert.equal(brevoCalls.length, 1);

        const call = brevoCalls[0];
        assert.equal(call.url, 'https://api.brevo.com/v3/smtp/email');
        assert.equal(call.init.method, 'POST');
        assert.equal(call.init.headers['api-key'], FAKE_BREVO_KEY);
        assert.equal(call.init.headers['content-type'], 'application/json');
        assert.ok(call.init.signal instanceof AbortSignal);

        const payload = JSON.parse(call.init.body);
        assert.deepEqual(payload.sender, { name: FAKE_MAIL_NAME, email: FAKE_MAIL_FROM });
        assert.deepEqual(payload.to, [{ email: activeEmail }]);
        assert.equal(payload.subject, 'Recuperación de Asistente Financiero');
        assert.match(payload.htmlContent, /Asistente Financiero/);

        const codeMatch = payload.textContent.match(/\b(\d{6})\b/);
        assert.ok(codeMatch, 'textContent debe contener el código de 6 dígitos');
        const code = codeMatch[1];

        // La respuesta HTTP nunca expone el código ni la API key
        assert.ok(!reqRes.raw.includes(code));
        assert.ok(!reqRes.raw.includes(FAKE_BREVO_KEY));

        // Completar flujo real: verificar-codigo -> cambiar-password
        const verifyRes = await reqJson('/auth/verificar-codigo', {
            method: 'POST',
            body: { correo: activeEmail, codigoIngresado: code },
        });
        assert.equal(verifyRes.status, 200, verifyRes.raw);
        assert.match(verifyRes.body.resetToken, /^[a-f0-9]{64}$/);

        const changeRes = await reqJson('/auth/cambiar-password', {
            method: 'POST',
            body: { correo: activeEmail, nuevaContrasena: newPass, resetToken: verifyRes.body.resetToken },
        });
        assert.equal(changeRes.status, 200, changeRes.raw);

        const afterVersion = (await db.query('SELECT token_version FROM usuarios WHERE id=$1', [activeUserId])).rows[0].token_version;
        assert.equal(Number(afterVersion), Number(beforeVersion) + 1);

        // Sesión previa revocada (401) y login con nueva contraseña exitoso (200)
        const oldPerfil = await reqJson('/auth/perfil', { token: activeToken });
        assert.equal(oldPerfil.status, 401);

        const newLogin = await reqJson('/auth/login', {
            method: 'POST',
            body: { correo: activeEmail, password: newPass },
        });
        assert.equal(newLogin.status, 200, newLogin.raw);
        assert.ok(newLogin.body.token);
    } finally {
        restoreMailEnv();
    }
});

test('Fallo HTTP 500 o timeout en Brevo retorna error controlado, no filtra secretos ni deja codigo huerfano', async () => {
    process.env.BREVO_API_KEY = FAKE_BREVO_KEY;
    process.env.MAIL_FROM = FAKE_MAIL_FROM;
    process.env.MAIL_FROM_NAME = FAKE_MAIL_NAME;
    process.env.SMTP_ENABLED = 'false';

    try {
        // Caso 3a: HTTP 500 desde Brevo con payload sensible simulado
        brevoCalls = [];
        brevoMockHandler = async () => new Response(JSON.stringify({
            code: 'internal_error',
            message: `upstream leak ${FAKE_BREVO_KEY}`,
        }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
        });

        const res500 = await reqJson('/auth/recuperar-password', {
            method: 'POST',
            body: { correo: activeEmail },
        });
        assert.equal(res500.status, 502, res500.raw);
        assert.equal(brevoCalls.length, 1);
        const sent500Code = JSON.parse(brevoCalls[0].init.body).textContent.match(/\b(\d{6})\b/)[1];
        assert.ok(!res500.raw.includes(FAKE_BREVO_KEY));
        assert.ok(!res500.raw.includes('upstream leak'));
        assert.ok(!res500.raw.includes(sent500Code));

        const rowAfter500 = (await db.query(
            'SELECT codigo_recuperacion, codigo_expiracion FROM usuarios WHERE id=$1',
            [activeUserId]
        )).rows[0];
        assert.equal(rowAfter500.codigo_recuperacion, null);
        assert.equal(rowAfter500.codigo_expiracion, null);

        // Caso 3b: timeout / error de red en fetch hacia Brevo
        brevoCalls = [];
        brevoMockHandler = async () => {
            const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
            throw timeoutErr;
        };

        const resTimeout = await reqJson('/auth/recuperar-password', {
            method: 'POST',
            body: { correo: activeEmail },
        });
        assert.equal(resTimeout.status, 503, resTimeout.raw);
        assert.equal(brevoCalls.length, 1);
        const sentTimeoutCode = JSON.parse(brevoCalls[0].init.body).textContent.match(/\b(\d{6})\b/)[1];
        assert.ok(!resTimeout.raw.includes(FAKE_BREVO_KEY));
        assert.ok(!resTimeout.raw.includes(sentTimeoutCode));

        const rowAfterTimeout = (await db.query(
            'SELECT codigo_recuperacion, codigo_expiracion FROM usuarios WHERE id=$1',
            [activeUserId]
        )).rows[0];
        assert.equal(rowAfterTimeout.codigo_recuperacion, null);
        assert.equal(rowAfterTimeout.codigo_expiracion, null);
    } finally {
        restoreMailEnv();
    }
});
