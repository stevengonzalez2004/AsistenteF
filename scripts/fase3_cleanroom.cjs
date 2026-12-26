'use strict';

/**
 * Fase 3 — Ingeniería Cleanroom y Certificación Estadística (Línea Base 1: v2.0.0-BL1)
 * Responsable: Anthony Jolaus Chevez Romero (achevez2@utmachala.edu.ec)
 *
 * Ejecuta 240 transacciones reales por HTTP contra Express (backend/src/app.js) +
 * PGlite en memoria (memory://) en puerto efímero 127.0.0.1:0, con muestreo PRNG
 * reproducible Mulberry32 (seed = 20261226) ponderado según el perfil operacional.
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { performance } = require('node:perf_hooks');

const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const EVIDENCIAS_DIR = path.join(ROOT_DIR, 'evidencias', 'BL1');
const backendRequire = createRequire(path.join(BACKEND_DIR, 'package.json'));

// Configuración aislada en memoria antes de cargar db/app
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

const jwt = backendRequire('jsonwebtoken');
const db = require(path.join(BACKEND_DIR, 'src/config/db'));
const { initialize } = require(path.join(BACKEND_DIR, 'scripts/init-local'));
const app = require(path.join(BACKEND_DIR, 'src/app'));

const SEED = 20261226;
const TOTAL_MUESTRAS = 240;
const ALPHA = 0.05;
const Z_95 = 1.959963984540054;

const ESCENARIOS = [
    {
        id: 'CR-OP-01',
        operacion: 'Consulta panel financiero multidivisa (GET /api/finanzas/panel)',
        requisito: 'RF-12',
        peso: 0.25,
        esperado: 'HTTP 200',
    },
    {
        id: 'CR-OP-02',
        operacion: 'Consulta carteras o historial (GET /api/finanzas/carteras | /historial)',
        requisito: 'RF-11',
        peso: 0.20,
        esperado: 'HTTP 200',
    },
    {
        id: 'CR-OP-03',
        operacion: 'Registro idempotente ingreso/gasto válido (POST /api/movimientos)',
        requisito: 'RF-04',
        peso: 0.18,
        esperado: 'HTTP 200/201',
    },
    {
        id: 'CR-OP-04',
        operacion: 'Transferencia interna idempotente (POST /api/finanzas/transferencias)',
        requisito: 'RF-05',
        peso: 0.12,
        esperado: 'HTTP 200',
    },
    {
        id: 'CR-OP-05',
        operacion: 'Entrada inválida fuera de dominio monto <=0 o NaN (POST /api/movimientos)',
        requisito: 'RF-08',
        peso: 0.08,
        esperado: 'HTTP 400',
    },
    {
        id: 'CR-OP-06',
        operacion: 'Consulta avisos, presupuestos o metas (GET /api/finanzas/avisos|presupuestos|metas)',
        requisito: 'RF-13',
        peso: 0.07,
        esperado: 'HTTP 200',
    },
    {
        id: 'CR-OP-07',
        operacion: 'Contrato RBAC AUDITOR lectura/escritura (GET /reportes/auditoria | POST /movimientos)',
        requisito: 'RF-02',
        peso: 0.06,
        esperado: 'HTTP 200 / 403',
    },
    {
        id: 'CR-OP-08',
        operacion: 'Consulta tasas o reporte IA local (GET /api/finanzas/tasas | /api/ia/reporte)',
        requisito: 'RF-14',
        peso: 0.04,
        esperado: 'HTTP 200',
    },
];

// PRNG reproducible Mulberry32
function mulberry32(seed) {
    let a = seed >>> 0;
    return function nextRandom() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function muestrearEscenario(u) {
    let acumulado = 0;
    for (const esc of ESCENARIOS) {
        acumulado += esc.peso;
        if (u < acumulado) return esc;
    }
    return ESCENARIOS[ESCENARIOS.length - 1];
}

// Utilidades monetarias exactas en centavos (BigInt)
function aCentavos(valorDecimal) {
    const str = String(valorDecimal).trim();
    const neg = str.startsWith('-');
    const abs = neg ? str.slice(1) : str;
    const [ent = '0', dec = ''] = abs.split('.');
    const c = BigInt(ent) * 100n + BigInt(dec.padEnd(2, '0').slice(0, 2));
    return neg ? -c : c;
}

function formatearUsd(cents) {
    const neg = cents < 0n;
    const abs = neg ? -cents : cents;
    const ent = abs / 100n;
    const dec = String(abs % 100n).padStart(2, '0');
    return `${neg ? '-' : ''}${ent}.${dec}`;
}

// Funciones estadísticas puras
function media(arr) {
    if (!arr.length) return 0;
    return arr.reduce((acc, v) => acc + v, 0) / arr.length;
}

function p95(arr) {
    if (!arr.length) return 0;
    const ord = [...arr].sort((a, b) => a - b);
    const idx = Math.max(0, Math.ceil(0.95 * ord.length) - 1);
    return ord[idx];
}

function wilson95(exitos, n, z = Z_95) {
    if (n <= 0) return { inf: 0, sup: 0 };
    const p = exitos / n;
    const z2 = z * z;
    const denom = 1 + z2 / n;
    const center = (p + z2 / (2 * n)) / denom;
    const margin = (z / denom) * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
    return {
        inf: Math.max(0, center - margin),
        sup: Math.min(1, center + margin),
    };
}

function logFactorial(k) {
    let s = 0;
    for (let i = 2; i <= k; i++) s += Math.log(i);
    return s;
}

function logChoose(n, k) {
    return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

function binomCdf(k, n, p) {
    if (p <= 0) return 1;
    if (p >= 1) return k >= n ? 1 : 0;
    const lp = Math.log(p);
    const lq = Math.log(1 - p);
    let suma = 0;
    for (let i = 0; i <= k; i++) {
        suma += Math.exp(logChoose(n, i) + i * lp + (n - i) * lq);
    }
    return Math.min(1, Math.max(0, suma));
}

function clopperPearsonLowerReliability(n, fallos, alpha = ALPHA) {
    if (n <= 0) return 0;
    if (fallos === 0) return Math.pow(alpha, 1 / n);
    if (fallos >= n) return 0;
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 80; iter++) {
        const mid = (lo + hi) / 2;
        if (binomCdf(fallos, n, mid) > alpha) lo = mid;
        else hi = mid;
    }
    return Math.max(0, 1 - hi);
}

function escaparCsv(val) {
    const s = String(val);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

function round(num, dec = 2) {
    const f = Math.pow(10, dec);
    return Math.round(num * f) / f;
}

async function httpJson(baseUrl, token, method, routePath, body, extraHeaders = {}) {
    const headers = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
    };
    const t0 = performance.now();
    const res = await fetch(baseUrl + routePath, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const durMs = performance.now() - t0;
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = { raw: text };
    }
    return { status: res.status, body: json, durMs };
}

function mesActualGuayaquil() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Guayaquil',
        year: 'numeric',
        month: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year').value;
    const m = parts.find((p) => p.type === 'month').value;
    return `${y}-${m}`;
}

async function main() {
    const fechaIso = new Date().toISOString();
    const rng = mulberry32(SEED);
    let server = null;
    let totalHttpRequests = 0;

    try {
        await initialize();

        // Verificar que la suma teórica de pesos sea 1.00
        const sumaPesos = ESCENARIOS.reduce((a, e) => a + e.peso, 0);
        if (Math.abs(sumaPesos - 1) > 1e-9) {
            throw new Error(`La suma de pesos debe ser 1.0, actual: ${sumaPesos}`);
        }

        // Sembrar usuarios base: USUARIO operativo y AUDITOR de solo lectura
        const insertedUsers = await db.query(
            `INSERT INTO usuarios(nombre, correo, rol, moneda, password)
             VALUES
               ('Usuario Cleanroom', 'cleanroom.user@example.test', 'USUARIO', 'USD', 'hash_no_expuesto_user'),
               ('Auditor Cleanroom', 'cleanroom.auditor@example.test', 'AUDITOR', 'USD', 'hash_no_expuesto_aud')
             RETURNING id, rol, token_version`
        );
        const usuario = insertedUsers.rows.find((r) => r.rol === 'USUARIO');
        const auditor = insertedUsers.rows.find((r) => r.rol === 'AUDITOR');

        await db.query(
            `INSERT INTO auditoria(usuario_id, accion, entidad, entidad_id, detalle)
             VALUES($1, 'CLEANROOM_INIT', 'usuarios', $1, $2::jsonb)`,
            [usuario.id, JSON.stringify({ linea_base: 'v2.0.0-BL1', seed: SEED })]
        );

        const tokenUsuario = jwt.sign(
            { id: usuario.id, version: usuario.token_version },
            process.env.JWT_SECRET,
            { expiresIn: '30m' }
        );
        const tokenAuditor = jwt.sign(
            { id: auditor.id, version: auditor.token_version },
            process.env.JWT_SECRET,
            { expiresIn: '30m' }
        );

        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        const port = server.address().port;
        const baseUrl = `http://127.0.0.1:${port}/api/`;

        // Setup mínimo por HTTP real (3 solicitudes) para dejar carteras y presupuesto listos
        const w1 = await httpJson(baseUrl, tokenUsuario, 'POST', 'finanzas/carteras', {
            nombre: 'Efectivo',
            saldo_inicial: '25000.00',
            moneda: 'USD',
        });
        totalHttpRequests++;
        if (w1.status !== 200 || !w1.body?.success) {
            throw new Error(`Fallo creando cartera Efectivo: ${w1.status} ${JSON.stringify(w1.body)}`);
        }

        const w2 = await httpJson(baseUrl, tokenUsuario, 'POST', 'finanzas/carteras', {
            nombre: 'Ahorro',
            saldo_inicial: '25000.00',
            moneda: 'USD',
        });
        totalHttpRequests++;
        if (w2.status !== 200 || !w2.body?.success) {
            throw new Error(`Fallo creando cartera Ahorro: ${w2.status} ${JSON.stringify(w2.body)}`);
        }

        const p1 = await httpJson(baseUrl, tokenUsuario, 'POST', 'finanzas/presupuestos', {
            categoria_id: null,
            mes: mesActualGuayaquil(),
            limite: '10000.00',
        });
        totalHttpRequests++;
        if (p1.status !== 200 || !p1.body?.success) {
            throw new Error(`Fallo creando presupuesto base: ${p1.status} ${JSON.stringify(p1.body)}`);
        }

        const carterasIds = { Efectivo: w1.body.data.id, Ahorro: w2.body.data.id };

        // Leer saldo inicial real desde PostgreSQL/PGlite
        const cuentasIniciales = (
            await db.query(
                'SELECT id, nombre, moneda, saldo_actual FROM cuentas WHERE usuario_id = $1 AND deleted_at IS NULL ORDER BY id',
                [usuario.id]
            )
        ).rows;
        const saldoInicialCents = cuentasIniciales.reduce((acc, r) => acc + aCentavos(r.saldo_actual), 0n);

        // Ledger exacto local en centavos (BigInt)
        let ingresosCents = 0n;
        let gastosCents = 0n;
        let movimientosIngresosNuevos = 0;
        let movimientosGastosNuevos = 0;
        let movimientosReplaysIdempotentes = 0;
        let transferenciasNuevas = 0;
        let transferenciasReplaysIdempotentes = 0;

        let lastMovIdem = null;
        let lastTransferIdem = null;
        let op02Toggle = 0;
        let op03Counter = 0;
        let op04Counter = 0;
        let op05Counter = 0;
        let op06Counter = 0;
        let op07Counter = 0;
        let op08Counter = 0;

        const invalidos = [-50, 0, '0.00', '-12.75', 'NaN', '-0.01'];
        const categoriasIngreso = ['Salario', 'Freelance', 'Otros'];
        const categoriasGasto = ['Alimentacion', 'Transporte', 'Servicios', 'Otros'];
        const montosInvalidosRegistrados = [];

        const statsPorEscenario = new Map(
            ESCENARIOS.map((e) => [
                e.id,
                {
                    escenario: e,
                    ejecuciones: 0,
                    exitos: 0,
                    fallos: 0,
                    latencias: [],
                    detallesFallo: [],
                },
            ])
        );
        const todasLatencias = [];

        // Ejecución de las 240 muestras aleatorias ponderadas
        for (let i = 1; i <= TOTAL_MUESTRAS; i++) {
            const esc = muestrearEscenario(rng());
            const st = statsPorEscenario.get(esc.id);
            let res;
            let ok = false;
            let detalleError = null;

            switch (esc.id) {
                case 'CR-OP-01': {
                    res = await httpJson(baseUrl, tokenUsuario, 'GET', 'finanzas/panel');
                    ok = res.status === 200 && res.body?.success === true && Boolean(res.body?.data);
                    if (!ok) detalleError = `status=${res.status}`;
                    break;
                }
                case 'CR-OP-02': {
                    const ruta = op02Toggle % 2 === 0 ? 'finanzas/carteras' : 'finanzas/historial';
                    op02Toggle++;
                    res = await httpJson(baseUrl, tokenUsuario, 'GET', ruta);
                    ok = res.status === 200 && res.body?.success === true && res.body?.data !== undefined;
                    if (!ok) detalleError = `ruta=${ruta} status=${res.status}`;
                    break;
                }
                case 'CR-OP-03': {
                    op03Counter++;
                    const esReplay = Boolean(lastMovIdem && op03Counter % 5 === 0);
                    if (esReplay) {
                        res = await httpJson(
                            baseUrl,
                            tokenUsuario,
                            'POST',
                            'movimientos',
                            lastMovIdem.body,
                            { 'Idempotency-Key': lastMovIdem.key }
                        );
                        ok = res.status === 200 && res.body?.success === true && res.body?.data?.repetido === true;
                        if (ok) movimientosReplaysIdempotentes++;
                        else detalleError = `replay status=${res.status} body=${JSON.stringify(res.body)}`;
                    } else {
                        const esIngreso = rng() < 0.5;
                        const montoCentsNum = 500 + Math.floor(rng() * 24501); // $5.00 a $250.00
                        const montoCents = BigInt(montoCentsNum);
                        const cuenta = rng() < 0.5 ? 'Efectivo' : 'Ahorro';
                        const catLista = esIngreso ? categoriasIngreso : categoriasGasto;
                        const categoria = catLista[Math.floor(rng() * catLista.length)];
                        const tipo = esIngreso ? 'INGRESO' : 'GASTO';
                        const body = {
                            tipo,
                            categoria,
                            monto: formatearUsd(montoCents),
                            cuenta_origen: cuenta,
                            descripcion: `Cleanroom sample ${i} ${tipo}`,
                            metodo_pago: 'TRANSFERENCIA',
                        };
                        const key = `cr_mov_${String(SEED).slice(-4)}_${String(i).padStart(3, '0')}`;
                        res = await httpJson(baseUrl, tokenUsuario, 'POST', 'movimientos', body, {
                            'Idempotency-Key': key,
                        });
                        ok = (res.status === 200 || res.status === 201) && res.body?.success === true;
                        if (ok && res.body?.data?.repetido !== true) {
                            if (esIngreso) {
                                ingresosCents += montoCents;
                                movimientosIngresosNuevos++;
                            } else {
                                gastosCents += montoCents;
                                movimientosGastosNuevos++;
                            }
                            lastMovIdem = { key, body };
                        } else if (!ok) {
                            detalleError = `status=${res.status} body=${JSON.stringify(res.body)}`;
                        }
                    }
                    break;
                }
                case 'CR-OP-04': {
                    op04Counter++;
                    const esReplay = Boolean(lastTransferIdem && op04Counter % 5 === 0);
                    if (esReplay) {
                        res = await httpJson(
                            baseUrl,
                            tokenUsuario,
                            'POST',
                            'finanzas/transferencias',
                            lastTransferIdem
                        );
                        ok = res.status === 200 && res.body?.success === true && res.body?.data?.repetido === true;
                        if (ok) transferenciasReplaysIdempotentes++;
                        else detalleError = `transfer replay status=${res.status} body=${JSON.stringify(res.body)}`;
                    } else {
                        const haciaAhorro = rng() < 0.5;
                        const origen_id = haciaAhorro ? carterasIds.Efectivo : carterasIds.Ahorro;
                        const destino_id = haciaAhorro ? carterasIds.Ahorro : carterasIds.Efectivo;
                        const montoCents = BigInt(100 + Math.floor(rng() * 14901)); // $1.00 a $150.00
                        const body = {
                            origen_id,
                            destino_id,
                            monto: formatearUsd(montoCents),
                            idempotencia: `cr_trf_${String(SEED).slice(-4)}_${String(i).padStart(3, '0')}`,
                            descripcion: `Cleanroom transfer ${i}`,
                        };
                        res = await httpJson(baseUrl, tokenUsuario, 'POST', 'finanzas/transferencias', body);
                        ok = res.status === 200 && res.body?.success === true && res.body?.data?.repetido === false;
                        if (ok) {
                            transferenciasNuevas++;
                            lastTransferIdem = body;
                        } else {
                            detalleError = `transfer status=${res.status} body=${JSON.stringify(res.body)}`;
                        }
                    }
                    break;
                }
                case 'CR-OP-05': {
                    const montoInvalido = invalidos[op05Counter % invalidos.length];
                    op05Counter++;
                    montosInvalidosRegistrados.push(String(montoInvalido));
                    const body = {
                        tipo: 'GASTO',
                        categoria: 'Otros',
                        monto: montoInvalido,
                        cuenta_origen: 'Efectivo',
                        descripcion: `Cleanroom invalid ${i}`,
                    };
                    res = await httpJson(baseUrl, tokenUsuario, 'POST', 'movimientos', body, {
                        'Idempotency-Key': `cr_inv_${String(SEED).slice(-4)}_${String(i).padStart(3, '0')}`,
                    });
                    ok = res.status === 400 && res.body?.success === false;
                    if (!ok) detalleError = `monto=${String(montoInvalido)} status=${res.status}`;
                    break;
                }
                case 'CR-OP-06': {
                    const rutas = ['finanzas/avisos', 'finanzas/presupuestos', 'finanzas/metas'];
                    const ruta = rutas[op06Counter % rutas.length];
                    op06Counter++;
                    res = await httpJson(baseUrl, tokenUsuario, 'GET', ruta);
                    ok = res.status === 200 && res.body?.success === true && res.body?.data !== undefined;
                    if (!ok) detalleError = `ruta=${ruta} status=${res.status}`;
                    break;
                }
                case 'CR-OP-07': {
                    const esLectura = op07Counter % 2 === 0;
                    op07Counter++;
                    if (esLectura) {
                        res = await httpJson(baseUrl, tokenAuditor, 'GET', 'reportes/auditoria?page=1&limit=10');
                        ok = res.status === 200 && res.body?.success === true && Boolean(res.body?.data?.resumen);
                        if (!ok) detalleError = `auditor GET status=${res.status}`;
                    } else {
                        res = await httpJson(
                            baseUrl,
                            tokenAuditor,
                            'POST',
                            'movimientos',
                            {
                                tipo: 'GASTO',
                                categoria: 'Otros',
                                monto: '10.00',
                                cuenta_origen: 'Efectivo',
                                descripcion: `Intento bloqueado auditor ${i}`,
                            },
                            { 'Idempotency-Key': `cr_aud_${String(SEED).slice(-4)}_${String(i).padStart(3, '0')}` }
                        );
                        ok =
                            res.status === 403 &&
                            res.body?.success === false &&
                            res.body?.code === 'AUDITOR_READ_ONLY';
                        if (!ok) detalleError = `auditor POST status=${res.status} code=${res.body?.code}`;
                    }
                    break;
                }
                case 'CR-OP-08': {
                    const ruta = op08Counter % 2 === 0 ? 'finanzas/tasas' : 'ia/reporte';
                    op08Counter++;
                    res = await httpJson(baseUrl, tokenUsuario, 'GET', ruta);
                    ok = res.status === 200 && res.body?.success === true && res.body?.data !== undefined;
                    if (!ok) detalleError = `ruta=${ruta} status=${res.status}`;
                    break;
                }
            }

            totalHttpRequests++;
            st.ejecuciones++;
            st.latencias.push(res.durMs);
            todasLatencias.push(res.durMs);
            if (ok) {
                st.exitos++;
            } else {
                st.fallos++;
                st.detallesFallo.push({ muestra: i, detalle: detalleError });
            }
        }

        // Verificación SQL real de la invariante contable global
        const cuentasFinales = (
            await db.query(
                'SELECT id, nombre, moneda, saldo_actual FROM cuentas WHERE usuario_id = $1 AND deleted_at IS NULL ORDER BY id',
                [usuario.id]
            )
        ).rows;
        const saldoFinalCents = cuentasFinales.reduce((acc, r) => acc + aCentavos(r.saldo_actual), 0n);
        const saldoEsperadoCents = saldoInicialCents + ingresosCents - gastosCents;
        const diferenciaCents = saldoFinalCents - saldoEsperadoCents;
        const invarianteCumplida = diferenciaCents === 0n;

        const movimientosSqlCount = (
            await db.query(
                'SELECT COUNT(*)::int AS total FROM movimientos WHERE usuario_id = $1 AND deleted_at IS NULL',
                [usuario.id]
            )
        ).rows[0].total;
        const movimientosEsperadosSql =
            cuentasIniciales.length + // aperturas
            movimientosIngresosNuevos +
            movimientosGastosNuevos +
            transferenciasNuevas;

        const solicitudesAuditor = (
            await db.query('SELECT COUNT(*)::int AS total FROM solicitudes WHERE usuario_id = $1', [auditor.id])
        ).rows[0].total;

        // Cálculos estadísticos globales y por escenario
        const totalExitos = [...statsPorEscenario.values()].reduce((a, s) => a + s.exitos, 0);
        const totalFallos = [...statsPorEscenario.values()].reduce((a, s) => a + s.fallos, 0);
        const fiabilidadEmpirica = (TOTAL_MUESTRAS - totalFallos) / TOTAL_MUESTRAS;
        const tasaFallos = totalFallos / TOTAL_MUESTRAS;
        const rInf95 = clopperPearsonLowerReliability(TOTAL_MUESTRAS, totalFallos, ALPHA);
        const tasaFalloSup95 = 1 - rInf95;
        const wilsonGlobal = wilson95(totalExitos, TOTAL_MUESTRAS, Z_95);
        const latenciaMediaGlobal = media(todasLatencias);
        const latenciaP95Global = p95(todasLatencias);

        const porEscenario = ESCENARIOS.map((esc) => {
            const st = statsPorEscenario.get(esc.id);
            const freqObs = st.ejecuciones / TOTAL_MUESTRAS;
            const tasaExitoPct = st.ejecuciones > 0 ? (st.exitos / st.ejecuciones) * 100 : 0;
            const w = wilson95(st.exitos, st.ejecuciones, Z_95);
            return {
                escenario_id: esc.id,
                operacion: esc.operacion,
                requisito: esc.requisito,
                esperado: esc.esperado,
                peso_teorico: esc.peso,
                ejecuciones: st.ejecuciones,
                frecuencia_observada: round(freqObs, 4),
                exitos: st.exitos,
                fallos: st.fallos,
                tasa_exito_pct: round(tasaExitoPct, 2),
                wilson_95_inf_pct: round(w.inf * 100, 2),
                wilson_95_sup_pct: round(w.sup * 100, 2),
                latencia_media_ms: round(media(st.latencias), 2),
                latencia_p95_ms: round(p95(st.latencias), 2),
                detalles_fallo: st.detallesFallo,
            };
        });

        // Asegurar carpeta de evidencias
        fs.mkdirSync(EVIDENCIAS_DIR, { recursive: true });

        // 1. Generar CSV
        const csvHeader =
            'escenario_id,operacion,requisito,peso_teorico,ejecuciones,frecuencia_observada,exitos,fallos,tasa_exito_pct,wilson_95_inf_pct,wilson_95_sup_pct,latencia_media_ms,latencia_p95_ms';
        const csvLines = [csvHeader];
        for (const r of porEscenario) {
            csvLines.push(
                [
                    r.escenario_id,
                    r.operacion,
                    r.requisito,
                    r.peso_teorico.toFixed(2),
                    r.ejecuciones,
                    r.frecuencia_observada.toFixed(4),
                    r.exitos,
                    r.fallos,
                    r.tasa_exito_pct.toFixed(2),
                    r.wilson_95_inf_pct.toFixed(2),
                    r.wilson_95_sup_pct.toFixed(2),
                    r.latencia_media_ms.toFixed(2),
                    r.latencia_p95_ms.toFixed(2),
                ]
                    .map(escaparCsv)
                    .join(',')
            );
        }
        const csvPath = path.join(EVIDENCIAS_DIR, 'fase3_cleanroom_muestra.csv');
        fs.writeFileSync(csvPath, csvLines.join('\n') + '\n', 'utf8');

        // 2. Dictamen técnico basado en resultados reales
        const certificado =
            totalFallos === 0 && invarianteCumplida && movimientosSqlCount === movimientosEsperadosSql && solicitudesAuditor === 0;
        const dictamen = certificado
            ? `CERTIFICADO EN BL1 (v2.0.0-BL1): ${totalExitos}/${TOTAL_MUESTRAS} transacciones conformes a especificación (0 fallos), fiabilidad empírica ${(fiabilidadEmpirica * 100).toFixed(2)}%, cota inferior exacta Cleanroom/Clopper-Pearson 95% = ${(rInf95 * 100).toFixed(2)}% (tasa de fallo <= ${(tasaFalloSup95 * 100).toFixed(2)}%), IC Wilson 95% = [${(wilsonGlobal.inf * 100).toFixed(2)}%, ${(wilsonGlobal.sup * 100).toFixed(2)}%]. Invariante contable global verificada con diferencia exacta $${formatearUsd(diferenciaCents)}.`
            : `NO CERTIFICADO — REVISIÓN REQUERIDA: ${totalFallos} fallos en ${TOTAL_MUESTRAS} muestras, invariante contable=${invarianteCumplida} (diferencia $${formatearUsd(diferenciaCents)}), movimientos SQL=${movimientosSqlCount}/${movimientosEsperadosSql}, solicitudes AUDITOR=${solicitudesAuditor}.`;

        // 3. Generar JSON de certificación
        const certificacion = {
            metadatos: {
                linea_base: 'v2.0.0-BL1',
                fase: 'Fase 3 — Ingeniería Cleanroom y Certificación Estadística',
                responsable: 'Anthony Jolaus Chevez Romero',
                correo: 'achevez2@utmachala.edu.ec',
                semilla_prng: SEED,
                algoritmo_prng: 'Mulberry32 (32-bit reproducible)',
                motor_db: 'PGlite memory:// (PostgreSQL WASM compatible)',
                entorno_http: `Express 4 (backend/src/app.js) en 127.0.0.1:${port}`,
                total_requests_http: totalHttpRequests,
                limite_rate_global: 300,
                fecha_iso: fechaIso,
            },
            plan_incrementos: [
                {
                    incremento: 'Inc-1',
                    nombre: 'Núcleo Auth/RBAC',
                    alcance: 'Registro, inicio de sesión JWT, rotación de refresh token, revocación por token_version, roles USUARIO/ADMINISTRADOR/AUDITOR y bitácora de auditoría.',
                    requisitos: ['RF-01', 'RF-02', 'RF-03', 'RF-10'],
                    precondiciones: [
                        'Migraciones 000_core.sql y 006_rol_auditor.sql aplicadas de forma idempotente.',
                        'Variables JWT_SECRET y REFRESH_JWT_SECRET configuradas en memoria de proceso.',
                    ],
                    postcondiciones: [
                        'Toda ruta protegida rechaza tokens ausentes, expirados (>1800 s) o con token_version obsoleta (HTTP 401).',
                        'El rol AUDITOR lee auditoría y reportes agregados (HTTP 200) y recibe HTTP 403 AUDITOR_READ_ONLY en toda mutación fuera de auth/*.',
                    ],
                    criterios_entrada: [
                        'Contrato OpenAPI base definido y esquema usuarios_rol_check actualizado.',
                        'Verificación estática de cajas completada sobre authMiddleware.js.',
                    ],
                    criterios_salida: [
                        'Suite auditor-rbac.test.cjs y core.test.js en verde.',
                        'Cero recibos en tabla solicitudes para intentos de escritura de AUDITOR.',
                    ],
                },
                {
                    incremento: 'Inc-2',
                    nombre: 'Operaciones Financieras e Idempotencia',
                    alcance: 'Carteras, ingresos, gastos, transferencias internas, presupuestos, metas, deudas, recordatorios y middleware transaccional Idempotency-Key.',
                    requisitos: ['RF-04', 'RF-05', 'RF-06', 'RF-08', 'RF-09'],
                    precondiciones: [
                        'Inc-1 verificado y activo.',
                        'Migraciones 001_finance.sql y 004_limits.sql aplicadas con restricciones de saldo y moneda.',
                    ],
                    postcondiciones: [
                        'Reintentos con misma clave Idempotency-Key e idéntico payload devuelven repetido:true sin duplicar efectos contables.',
                        'Entradas con montos <= 0, no numéricos o con más de 2 decimales se rechazan con HTTP 400 sin mutación de saldo.',
                        'Invariante contable global: suma(saldo_actual) == saldo_inicial + ingresos_validos - gastos_validos.',
                    ],
                    criterios_entrada: [
                        'Validación estática de operation.js, ledgerService.js y validators/movimientosValidators.js.',
                        'Reglas de bloqueo pesimista FOR UPDATE en cuentas ordenadas por id.',
                    ],
                    criterios_salida: [
                        'Suite finance.test.js, quick-expenses.test.cjs y validacion.test.cjs en verde.',
                        'Diferencia exacta de invariante contable igual a 0.00 en prueba estadística Cleanroom.',
                    ],
                },
                {
                    incremento: 'Inc-3',
                    nombre: 'Multidivisa/Espacios/Auditoría Web+Móvil',
                    alcance: 'Conversión y transferencias multidivisa con confirmación de tasa, espacios colaborativos, panel analítico, avisos, tasas externas/IA local y vistas solo lectura para AUDITOR en Angular y Flutter.',
                    requisitos: ['RF-07', 'RF-11', 'RF-12', 'RF-13', 'RF-14'],
                    precondiciones: [
                        'Inc-1 e Inc-2 verificados.',
                        'Migraciones 002_currency.sql, 003_multicurrency.sql y 005_spaces.sql aplicadas.',
                    ],
                    postcondiciones: [
                        'Transferencias entre divisas exigen confirmación explícita de tasa vigente (HTTP 409 TASA_CAMBIADA si varía).',
                        'El panel consolida saldos sin mezclar monedas sin tasa y expone avisos, presupuestos y metas coherentes.',
                        'Cobertura OpenAPI alineada con rutas montadas en backend/src/routes/index.js.',
                    ],
                    criterios_entrada: [
                        'Revisión de multicurrency.js, fx.js y rutas financeRoutes.js/iaRoutes.js/reportesRoutes.js.',
                        'Perfil de uso operacional de 8 escenarios ponderados (suma de pesos = 1.00).',
                    ],
                    criterios_salida: [
                        'Suite multidivisa.test.cjs, currency.test.cjs, ia-local.test.cjs y platform.test.cjs en verde.',
                        'Muestreo estadístico Cleanroom (n = 240, semilla 20261226) completado y certificado.',
                    ],
                },
            ],
            verificacion_cajas_previa_integracion: {
                black_box: [
                    {
                        modulo: 'backend/src/middlewares/authMiddleware.js',
                        contrato: '(headers.authorization, usuario.rol, req.method) -> next() | HTTP 401/403',
                        observacion: 'Verifica Bearer JWT HS256, expiración <= 1800 s, usuario activo (deleted_at IS NULL) y token_version; bloquearEscrituraAuditor permite GET/HEAD/OPTIONS y rechaza mutaciones de AUDITOR con 403 AUDITOR_READ_ONLY.',
                    },
                    {
                        modulo: 'backend/src/middlewares/operation.js',
                        contrato: '(Idempotency-Key, req.method, req.originalUrl, req.body) -> ejecución única | {repetido:true} | HTTP 400/403/409',
                        observacion: 'Valida formato /^[A-Za-z0-9_-]{8,80}$/, calcula huella SHA-256 de [method, originalUrl, body], impide uso por AUDITOR antes de abrir transacción y garantiza recibo atómico en tabla solicitudes.',
                    },
                    {
                        modulo: 'backend/src/finance/multicurrency.js',
                        contrato: '(uid, {origen_id, destino_id, monto, idempotencia, confirmar?, tasa?}) -> transferencia atómica | HTTP 400/404/409',
                        observacion: 'Si origen y destino comparten moneda, no requiere tasa; si difieren, exige confirmar===true y coincidencia exacta de tasa (409 TASA_CAMBIADA si cambió). Rechaza reutilización de idempotencia con payload distinto (409 IDEMPOTENCIA_CONFLICTO).',
                    },
                    {
                        modulo: 'backend/src/utils/validation.js + validators/movimientosValidators.js',
                        contrato: 'monto -> string decimal "E.DD" (0.01..999999999.99) | HTTP 400',
                        observacion: 'Rechaza negativos, cero, NaN, cadenas no numéricas y >2 decimales mediante regex /^\\d+(\\.\\d{1,2})?$/ y aritmética BigInt exacta.',
                    },
                ],
                state_box: [
                    {
                        entidad: 'usuarios (token_version, rol, deleted_at)',
                        estados_validos: 'rol ∈ {USUARIO, ADMINISTRADOR, AUDITOR}; token_version entero monótono >= 0; deleted_at NULL (activo) o timestamp (baja lógica).',
                        transicion_verificada: 'Logout o cambio de contraseña/seguridad incrementa token_version, invalidando inmediatamente JWT emitidos previamente; usuarios con deleted_at != NULL quedan bloqueados en verificarToken.',
                    },
                    {
                        entidad: 'solicitudes (usuario_id, clave, huella)',
                        estados_validos: 'Ausente -> Confirmada (INSERT dentro de la misma transacción que la mutación).',
                        transicion_verificada: 'Si la mutación devuelve HTTP >= 400, el rechazo lanza Error("REJECTED") y revierte la transacción completa: no quedan recibos huérfanos para entradas inválidas ni para rechazos 403 de AUDITOR.',
                    },
                    {
                        entidad: 'cuentas (saldo_actual, moneda, deleted_at)',
                        estados_validos: 'saldo_actual >= 0.00 en moneda ISO validada; bloqueada con FOR UPDATE en orden ascendente de id durante cada movimiento.',
                        transicion_verificada: 'INGRESO suma monto, GASTO resta si saldo >= monto, TRANSFERENCIA debita origen y acredita destino (con monto_destino si hay conversión). Conversión de cartera usa set_config("af.conversion_cartera") para preservar historial.',
                    },
                    {
                        entidad: 'fin_transferencias (usuario_id, movimiento_id, idempotencia, solicitud)',
                        estados_validos: 'Ausente -> Registrada (1:1 con movimiento de transferencia).',
                        transicion_verificada: 'Si existe idempotencia con misma solicitud JSON, retorna repetido:true sin volver a mover saldos; si la solicitud difiere, lanza 409 IDEMPOTENCIA_CONFLICTO.',
                    },
                ],
                clear_box: [
                    {
                        modulo: 'backend/src/middlewares/authMiddleware.js',
                        estructura_control: 'Secuencia de 4 guardias tempranas (token presente -> firma HS256 -> payload.iat + 1800 -> consulta BD token_version/deleted_at); ramas de rol con normalización toUpperCase() y allowlist explícita.',
                        hallazgo: 'Sin rutas de escape que llamen a next() ante error de verificación; comparación numérica estricta Number(payload.version ?? -1) !== u.token_version.',
                    },
                    {
                        modulo: 'backend/src/middlewares/operation.js',
                        estructura_control: 'Cortocircuito si falta Idempotency-Key o método no es mutación; verificación de token y bloqueo AUDITOR antes de db.withTransaction; INSERT ... ON CONFLICT DO NOTHING RETURNING clave dentro de db.context.run(c, next).',
                        hallazgo: 'Propagación exacta de contexto transaccional mediante AsyncLocalStorage (db.context.run) y restauración de res.json en rama catch para evitar doble envío o fugas de respuesta.',
                    },
                    {
                        modulo: 'backend/src/finance/multicurrency.js',
                        estructura_control: 'previewTransfer() bifurca por igualdad de moneda; transfer() ejecuta BLOQUEO SELECT ... FOR UPDATE sobre usuarios, comprueba prior idempotency, llama movement() y registra fin_transferencias dentro de una única transacción.',
                        hallazgo: 'Aislamiento de lectura/escritura ante concurrencia y conservación histórica explícita en convertWallet() sin recalcular movimientos anteriores.',
                    },
                    {
                        modulo: 'backend/src/services/ledgerService.js',
                        estructura_control: 'applyEffects() agrega deltas en Map por cuenta_id y ordena claves ascendentemente ([...changes].sort((a,b)=>a[0]-b[0])) antes de adquirir FOR UPDATE.',
                        hallazgo: 'El ordenamiento determinístico de bloqueos previene deadlocks en transferencias cruzadas concurrentes y usa BigInt en centavos para eliminar errores de coma flotante IEEE-754.',
                    },
                ],
            },
            diferenciacion_metodologica: {
                verificacion_correccion_funcional: {
                    enfoque: 'Estático / Deductivo (sin ejecución aleatoria)',
                    tecnica_cleanroom: 'Revisión rigurosa por cajas (Black Box, State Box, Clear Box) e invariantes de programa.',
                    pregunta_que_responde: '¿El diseño y el código implementan exactamente la especificación para toda entrada válida e inválida?',
                    evidencia_bl1: 'Inspección de authMiddleware.js, operation.js, multicurrency.js, ledgerService.js y migraciones SQL.',
                    limitacion: 'No cuantifica la probabilidad de fallo observada bajo la mezcla real de uso operacional ni latencias HTTP/BD.',
                },
                pruebas_estadisticas_perfil_uso: {
                    enfoque: 'Empírico / Inductivo (muestreo aleatorio ponderado)',
                    tecnica_cleanroom: 'Ejecución de n = 240 transacciones HTTP reales muestreadas con PRNG reproducible Mulberry32 (seed = 20261226) según probabilidades del perfil operacional.',
                    pregunta_que_responde: '¿Cuál es la fiabilidad observada y su cota inferior exacta de confianza al 95% bajo el perfil de uso esperado?',
                    evidencia_bl1: 'fase3_cleanroom_muestra.csv, fase3_cleanroom_ejecucion.txt y métricas Clopper-Pearson / Wilson 95%.',
                    limitacion: 'No sustituye la demostración deductiva de invariantes ni cubre flujos externos en vivo desactivados (FX/Groq).',
                },
            },
            resultados_estadisticos: {
                global: {
                    n: TOTAL_MUESTRAS,
                    exitos: totalExitos,
                    fallos: totalFallos,
                    fiabilidad_empirica: round(fiabilidadEmpirica, 6),
                    fiabilidad_empirica_pct: round(fiabilidadEmpirica * 100, 2),
                    tasa_fallos: round(tasaFallos, 6),
                    tasa_fallos_pct: round(tasaFallos * 100, 2),
                    nivel_confianza_pct: 95,
                    alfa: ALPHA,
                    clopper_pearson_r_inf_95: round(rInf95, 6),
                    clopper_pearson_r_inf_95_pct: round(rInf95 * 100, 2),
                    formula_cota_inferior: totalFallos === 0 ? '0.05^(1/240)' : 'Bisección CDF Binomial (Clopper-Pearson exacta)',
                    cota_superior_tasa_fallo_95: round(tasaFalloSup95, 6),
                    cota_superior_tasa_fallo_95_pct: round(tasaFalloSup95 * 100, 2),
                    wilson_95_inf_pct: round(wilsonGlobal.inf * 100, 2),
                    wilson_95_sup_pct: round(wilsonGlobal.sup * 100, 2),
                    latencia_media_ms: round(latenciaMediaGlobal, 2),
                    latencia_p95_ms: round(latenciaP95Global, 2),
                },
                por_escenario: porEscenario,
                trazabilidad_rf: {
                    regla: 'Máximo 2 casos por requisito (RF-xx / RNF-xx)',
                    max_casos_por_requisito_observado: 1,
                    mapa: Object.fromEntries(ESCENARIOS.map((e) => [e.requisito, [e.id]])),
                },
                detalle_operaciones_muestreadas: {
                    movimientos_ingresos_nuevos: movimientosIngresosNuevos,
                    movimientos_gastos_nuevos: movimientosGastosNuevos,
                    movimientos_replays_idempotentes: movimientosReplaysIdempotentes,
                    transferencias_nuevas: transferenciasNuevas,
                    transferencias_replays_idempotentes: transferenciasReplaysIdempotentes,
                    montos_invalidos_enviados_count: montosInvalidosRegistrados.length,
                    solicitudes_huellas_auditor_en_bd: solicitudesAuditor,
                },
            },
            invariante_contable: {
                formula: 'SUM(cuentas.saldo_actual) == saldo_inicial + ingresos_validos - gastos_validos',
                moneda: 'USD',
                cuentas_iniciales: cuentasIniciales.map((c) => ({
                    id: c.id,
                    nombre: c.nombre,
                    moneda: c.moneda,
                    saldo_inicial_usd: formatearUsd(aCentavos(c.saldo_actual)),
                })),
                cuentas_finales: cuentasFinales.map((c) => ({
                    id: c.id,
                    nombre: c.nombre,
                    moneda: c.moneda,
                    saldo_final_usd: formatearUsd(aCentavos(c.saldo_actual)),
                })),
                saldo_inicial_centavos: saldoInicialCents.toString(),
                saldo_inicial_usd: formatearUsd(saldoInicialCents),
                ingresos_validos_centavos: ingresosCents.toString(),
                ingresos_validos_usd: formatearUsd(ingresosCents),
                gastos_validos_centavos: gastosCents.toString(),
                gastos_validos_usd: formatearUsd(gastosCents),
                transferencias_neto_usd: '0.00',
                saldo_esperado_centavos: saldoEsperadoCents.toString(),
                saldo_esperado_usd: formatearUsd(saldoEsperadoCents),
                saldo_final_sql_centavos: saldoFinalCents.toString(),
                saldo_final_sql_usd: formatearUsd(saldoFinalCents),
                diferencia_centavos: diferenciaCents.toString(),
                diferencia_usd: formatearUsd(diferenciaCents),
                invariante_cumplida: invarianteCumplida,
                movimientos_sql_activos: movimientosSqlCount,
                movimientos_esperados_sql: movimientosEsperadosSql,
                movimientos_concuerdan: movimientosSqlCount === movimientosEsperadosSql,
            },
            conclusion_certificacion: {
                certificado,
                estado: certificado ? 'CERTIFICADO' : 'NO_CERTIFICADO',
                dictamen,
                nota_alcance: 'La certificación estadística aplica al núcleo HTTP/Express + SQL PGlite en modo test (AI_PROVIDER=disabled, FX_PROVIDER=off). Proveedores externos en vivo (Groq, Frankfurter, Google OAuth) y MFA/2FA quedan fuera de BL1.',
            },
        };

        const jsonPath = path.join(EVIDENCIAS_DIR, 'fase3_cleanroom_certificacion.json');
        fs.writeFileSync(jsonPath, JSON.stringify(certificacion, null, 2) + '\n', 'utf8');

        // 4. Generar TXT detallado de ejecución
        const txtLines = [
            '================================================================================',
            'FASE 3 — INGENIERÍA CLEANROOM Y CERTIFICACIÓN ESTADÍSTICA (v2.0.0-BL1)',
            '================================================================================',
            `Fecha ISO          : ${fechaIso}`,
            'Responsable        : Anthony Jolaus Chevez Romero (achevez2@utmachala.edu.ec)',
            `Semilla PRNG       : ${SEED} (Mulberry32 reproducible)`,
            `Servidor HTTP      : http://127.0.0.1:${port}/api/ (Express real + PGlite memory://)`,
            `Total muestras (n) : ${TOTAL_MUESTRAS}`,
            `Total req HTTP     : ${totalHttpRequests} (setup=3 + muestras=${TOTAL_MUESTRAS}; límite limiterGlobal=300)`,
            '',
            '--- RESUMEN POR ESCENARIO (PERFIL OPERACIONAL) ---',
            'ID       | RF    | Peso | Ejec | FreqObs | OK  | Err | Exito% | Wilson95%       | Med(ms) | P95(ms)',
            '---------+-------+------+------+---------+-----+-----+--------+-----------------+---------+--------',
            ...porEscenario.map((r) =>
                [
                    r.escenario_id.padEnd(8),
                    r.requisito.padEnd(5),
                    r.peso_teorico.toFixed(2).padStart(4),
                    String(r.ejecuciones).padStart(4),
                    r.frecuencia_observada.toFixed(4).padStart(7),
                    String(r.exitos).padStart(3),
                    String(r.fallos).padStart(3),
                    `${r.tasa_exito_pct.toFixed(2)}%`.padStart(6),
                    `[${r.wilson_95_inf_pct.toFixed(2)}, ${r.wilson_95_sup_pct.toFixed(2)}]`.padEnd(15),
                    r.latencia_media_ms.toFixed(2).padStart(7),
                    r.latencia_p95_ms.toFixed(2).padStart(7),
                ].join(' | ')
            ),
            '',
            '--- DETALLE OPERACIONES IDEMPOTENTES, INVÁLIDAS Y RBAC ---',
            `Ingresos nuevos (POST /api/movimientos)     : ${movimientosIngresosNuevos} ($${formatearUsd(ingresosCents)})`,
            `Gastos nuevos (POST /api/movimientos)       : ${movimientosGastosNuevos} ($${formatearUsd(gastosCents)})`,
            `Replays idempotentes movimientos (HTTP 200) : ${movimientosReplaysIdempotentes}`,
            `Transferencias nuevas                       : ${transferenciasNuevas}`,
            `Replays idempotentes transferencias (200)   : ${transferenciasReplaysIdempotentes}`,
            `Entradas inválidas verificadas (HTTP 400)   : ${montosInvalidosRegistrados.length}`,
            `Recibos en tabla solicitudes para AUDITOR   : ${solicitudesAuditor}`,
            '',
            '--- INVARIANTE CONTABLE GLOBAL (VERIFICACIÓN SQL REAL) ---',
            `Saldo inicial SQL        : $${formatearUsd(saldoInicialCents)} (${saldoInicialCents} centavos)`,
            `(+) Ingresos válidos     : $${formatearUsd(ingresosCents)} (${ingresosCents} centavos)`,
            `(-) Gastos válidos       : $${formatearUsd(gastosCents)} (${gastosCents} centavos)`,
            `(0) Transferencias netas : $0.00`,
            `(=) Saldo esperado       : $${formatearUsd(saldoEsperadoCents)} (${saldoEsperadoCents} centavos)`,
            `Saldo final SQL          : $${formatearUsd(saldoFinalCents)} (${saldoFinalCents} centavos)`,
            `Diferencia exacta        : $${formatearUsd(diferenciaCents)} (${diferenciaCents} centavos) -> ${invarianteCumplida ? 'OK' : 'FALLO'}`,
            `Movimientos activos SQL  : ${movimientosSqlCount} (esperados: ${movimientosEsperadosSql}) -> ${movimientosSqlCount === movimientosEsperadosSql ? 'OK' : 'FALLO'}`,
            '',
            'Detalle de carteras finales:',
            ...cuentasFinales.map(
                (c) => `  - [${c.id}] ${c.nombre} (${c.moneda}): $${formatearUsd(aCentavos(c.saldo_actual))}`
            ),
            '',
            '--- MÉTRICAS ESTADÍSTICAS GLOBALES ---',
            `Éxitos / Fallos                             : ${totalExitos} / ${totalFallos} (n = ${TOTAL_MUESTRAS})`,
            `Fiabilidad empírica (n - f) / n             : ${(fiabilidadEmpirica * 100).toFixed(4)}%`,
            `Tasa de fallos observada (f / n)            : ${(tasaFallos * 100).toFixed(4)}%`,
            `Cota inferior Cleanroom/Clopper-Pearson 95% : ${(rInf95 * 100).toFixed(4)}% (fórmula: ${totalFallos === 0 ? '0.05^(1/240)' : 'bisección binomial exacta'})`,
            `Cota superior tasa de fallo (1 - R_inf_95)  : ${(tasaFalloSup95 * 100).toFixed(4)}%`,
            `IC Wilson 95% global                        : [${(wilsonGlobal.inf * 100).toFixed(2)}%, ${(wilsonGlobal.sup * 100).toFixed(2)}%]`,
            `Latencia global media / P95                 : ${latenciaMediaGlobal.toFixed(2)} ms / ${latenciaP95Global.toFixed(2)} ms`,
            '',
            '--- DICTAMEN DE CERTIFICACIÓN ---',
            dictamen,
            '',
            '--- ARCHIVOS GENERADOS ---',
            `CSV  : ${path.relative(ROOT_DIR, csvPath)}`,
            `JSON : ${path.relative(ROOT_DIR, jsonPath)}`,
            'TXT  : evidencias/BL1/fase3_cleanroom_ejecucion.txt',
            '================================================================================',
        ];

        const txtPath = path.join(EVIDENCIAS_DIR, 'fase3_cleanroom_ejecucion.txt');
        const txtContent = txtLines.join('\n') + '\n';
        fs.writeFileSync(txtPath, txtContent, 'utf8');
        process.stdout.write(txtContent);

        if (!certificado) {
            process.exitCode = 1;
        }
    } finally {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (db?.pool?.end) {
            await db.pool.end();
        }
    }
}

main().catch((err) => {
    console.error('[fase3-cleanroom] Error fatal:', err);
    process.exit(1);
});
