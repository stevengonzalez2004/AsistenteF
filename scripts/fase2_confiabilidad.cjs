'use strict';

/**
 * Fase 2 — Confiabilidad, Tolerancia a Fallos y Perfil Operacional (v2.0.0-BL1)
 * Responsable: Pablo Fernando Jara Vinueza (pjara9@utmachala.edu.ec)
 *
 * Modos:
 *   - Padre (sin --server-worker): orquesta PGlite temporal en disco, ejecuta 4 ciclos
 *     operativos (160 ops HTTP reales según perfil operacional) e induce 4 incidentes
 *     controlados reales (REL-01..REL-04), calculando MTTF, MTTR, MTBF, Disponibilidad,
 *     latencias P50/P95 e integridad contable final contra SQL.
 *   - Hijo (--server-worker): levanta backend/src/app.js + initialize() sobre la PGlite
 *     temporal indicada en PGLITE_DATA_DIR, con endpoints de control locales /__harness/*
 *     (exclusivos de este proceso harness, sin modificar backend/src/).
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createRequire } = require('node:module');

const REPO_ROOT = path.resolve(__dirname, '..');
const EVIDENCIAS_DIR = path.join(REPO_ROOT, 'evidencias', 'BL1');
const backendRequire = createRequire(path.resolve(__dirname, '../backend/package.json'));

const METADATA = {
  linea_base: 'v2.0.0-BL1',
  fase: 'Fase 2 — Confiabilidad, Tolerancia a Fallos y Perfil Operacional',
  responsable: 'Pablo Fernando Jara Vinueza',
  correo: 'pjara9@utmachala.edu.ec',
  usuario_prueba: {
    nombre: 'Operador Confiabilidad BL1',
    correo: 'rel.ops@utmachala.test',
    password: 'RelOps!2026#BL1',
    rol: 'USUARIO',
  },
  saldos_iniciales_cents: {
    principal: 500000, // $5,000.00 USD
    ahorros: 100000,   // $1,000.00 USD
  },
};

const OPERATIONAL_PROFILE = [
  { id: 'OP-01', nombre: 'Consulta de panel multidivisa', metodo: 'GET', ruta: '/api/finanzas/panel', peso_teorico: 0.35, criticidad: 'ALTA', requisito: 'RF-12' },
  { id: 'OP-02', nombre: 'Consulta de carteras e historial', metodo: 'GET', ruta: '/api/finanzas/carteras | /api/finanzas/historial', peso_teorico: 0.25, criticidad: 'MEDIA', requisito: 'RF-11' },
  { id: 'OP-03', nombre: 'Registro idempotente de movimientos', metodo: 'POST', ruta: '/api/movimientos', peso_teorico: 0.20, criticidad: 'CRITICA', requisito: 'RF-04' },
  { id: 'OP-04', nombre: 'Transferencia interna idempotente', metodo: 'POST', ruta: '/api/finanzas/transferencias', peso_teorico: 0.12, criticidad: 'CRITICA', requisito: 'RF-05' },
  { id: 'OP-05', nombre: 'Presupuestos y salud operativa', metodo: 'GET', ruta: '/api/finanzas/presupuestos | /api/health', peso_teorico: 0.08, criticidad: 'MEDIA', requisito: 'RNF-04' },
];

// Asignación determinística por ciclo (40 ops/ciclo × 4 ciclos = 160 ops totales).
// Total exacto: OP-01=56 (0.3500), OP-02=40 (0.2500), OP-03=32 (0.2000), OP-04=19 (0.11875), OP-05=13 (0.08125).
const CYCLE_QUOTAS = [
  { 'OP-01': 14, 'OP-02': 10, 'OP-03': 8, 'OP-04': 5, 'OP-05': 3 },
  { 'OP-01': 14, 'OP-02': 10, 'OP-03': 8, 'OP-04': 5, 'OP-05': 3 },
  { 'OP-01': 14, 'OP-02': 10, 'OP-03': 8, 'OP-04': 5, 'OP-05': 3 },
  { 'OP-01': 14, 'OP-02': 10, 'OP-03': 8, 'OP-04': 4, 'OP-05': 4 },
];

function moneyFromCents(cents) {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function dbMoneyToCents(val) {
  return Math.round(Number(val) * 100);
}

function round(n, decimals = 4) {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function percentile(sortedValues, p) {
  if (!sortedValues.length) return 0;
  const idx = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, idx))];
}

function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildCycleSequence(quotas) {
  const pool = [];
  for (const [opId, count] of Object.entries(quotas)) {
    for (let i = 0; i < count; i += 1) {
      pool.push(opId);
    }
  }
  // Intercalado determinístico (stride coprimo) para distribuir operaciones en el ciclo.
  const out = [];
  const remaining = { ...quotas };
  const total = pool.length;
  const order = ['OP-01', 'OP-02', 'OP-03', 'OP-04', 'OP-05'];
  const weights = { 'OP-01': 14, 'OP-02': 10, 'OP-03': 8, 'OP-04': 5, 'OP-05': 3 };
  const acc = { 'OP-01': 0, 'OP-02': 0, 'OP-03': 0, 'OP-04': 0, 'OP-05': 0 };
  for (let i = 0; i < total; i += 1) {
    let chosen = null;
    let best = -Infinity;
    for (const op of order) {
      if (remaining[op] <= 0) continue;
      acc[op] += weights[op];
      if (acc[op] > best) {
        best = acc[op];
        chosen = op;
      }
    }
    if (!chosen) break;
    acc[chosen] -= total;
    remaining[chosen] -= 1;
    out.push(chosen);
  }
  return out;
}

// =====================================================================
// MODO SUBPROCESO SERVIDOR (--server-worker)
// =====================================================================
async function runServerWorker() {
  const port = Number(process.env.PORT);
  const controlToken = process.env.HARNESS_CONTROL_TOKEN;
  const initSeed = process.env.HARNESS_INIT_SEED === '1';

  const express = backendRequire('express');
  const bcrypt = backendRequire('bcryptjs');
  const db = require('../backend/src/config/db');
  const { initialize } = require('../backend/scripts/init-local');
  const financeService = require('../backend/src/finance/service');
  const mc = require('../backend/src/finance/multicurrency');
  const backendApp = require('../backend/src/app');

  await initialize();

  async function readSnapshot() {
    const cuentas = (await db.query(
      'SELECT id, nombre, moneda, saldo_actual FROM cuentas WHERE deleted_at IS NULL ORDER BY id'
    )).rows.map(c => ({
      id: c.id,
      nombre: c.nombre,
      moneda: c.moneda,
      saldo_actual: c.saldo_actual,
      saldo_cents: dbMoneyToCents(c.saldo_actual),
    }));
    const totalCents = cuentas.reduce((sum, c) => sum + c.saldo_cents, 0);
    const movCount = Number((await db.query('SELECT COUNT(*) AS n FROM movimientos WHERE deleted_at IS NULL')).rows[0].n);
    const txCount = Number((await db.query('SELECT COUNT(*) AS n FROM fin_transferencias')).rows[0].n);
    const solCount = Number((await db.query('SELECT COUNT(*) AS n FROM solicitudes')).rows[0].n);
    const userCount = Number((await db.query('SELECT COUNT(*) AS n FROM usuarios WHERE deleted_at IS NULL')).rows[0].n);
    const auditCount = Number((await db.query('SELECT COUNT(*) AS n FROM auditoria')).rows[0].n);
    return {
      cuentas,
      total_cents: totalCents,
      total_decimal: moneyFromCents(totalCents),
      movimientos_activos: movCount,
      transferencias: txCount,
      solicitudes_idempotencia: solCount,
      usuarios_activos: userCount,
      eventos_auditoria: auditCount,
    };
  }

  let seedInfo = null;
  if (initSeed) {
    const passwordHash = await bcrypt.hash(METADATA.usuario_prueba.password, 10);
    const uRow = (await db.query(
      `INSERT INTO usuarios (nombre, correo, password, rol, moneda)
       VALUES ($1, $2, $3, $4, 'USD')
       RETURNING id, correo, rol`,
      [METADATA.usuario_prueba.nombre, METADATA.usuario_prueba.correo, passwordHash, METADATA.usuario_prueba.rol]
    )).rows[0];

    const principal = await financeService.createWallet(uRow.id, {
      nombre: 'Principal',
      saldo_inicial: moneyFromCents(METADATA.saldos_iniciales_cents.principal),
      moneda: 'USD',
    });
    const ahorros = await financeService.createWallet(uRow.id, {
      nombre: 'Ahorros',
      saldo_inicial: moneyFromCents(METADATA.saldos_iniciales_cents.ahorros),
      moneda: 'USD',
    });

    seedInfo = {
      userId: uRow.id,
      principalId: principal.id,
      ahorrosId: ahorros.id,
      initialTotalCents: METADATA.saldos_iniciales_cents.principal + METADATA.saldos_iniciales_cents.ahorros,
    };
  } else {
    const uRow = (await db.query(
      'SELECT id FROM usuarios WHERE correo = $1 AND deleted_at IS NULL',
      [METADATA.usuario_prueba.correo]
    )).rows[0];
    const cuentas = (await db.query(
      'SELECT id, nombre, saldo_actual FROM cuentas WHERE usuario_id = $1 AND deleted_at IS NULL ORDER BY id',
      [uRow.id]
    )).rows;
    seedInfo = {
      userId: uRow.id,
      principalId: cuentas.find(c => c.nombre === 'Principal').id,
      ahorrosId: cuentas.find(c => c.nombre === 'Ahorros').id,
      initialTotalCents: cuentas.reduce((sum, c) => sum + dbMoneyToCents(c.saldo_actual), 0),
    };
  }

  // Estado de inyección controlada en memoria (solo dentro del worker harness).
  const faultState = {
    mode: 'none', // 'none' | '503' | 'delay'
    delayMs: 0,
    injected503Count: 0,
    injectedDelayCount: 0,
  };

  const harnessApp = express();
  harnessApp.disable('x-powered-by');

  harnessApp.use('/__harness', express.json(), (req, res, next) => {
    if (req.get('x-harness-token') !== controlToken) {
      return res.status(403).json({ success: false, message: 'No autorizado.' });
    }
    return next();
  });

  harnessApp.post('/__harness/fault', (req, res) => {
    const { mode = 'none', delayMs = 0 } = req.body || {};
    faultState.mode = mode;
    faultState.delayMs = Math.max(0, Number(delayMs) || 0);
    return res.json({ success: true, faultState: { ...faultState } });
  });

  harnessApp.get('/__harness/snapshot', async (req, res) => {
    try {
      const snap = await readSnapshot();
      return res.json({ success: true, data: snap, faultState: { ...faultState } });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  harnessApp.post('/__harness/induce-tx-fault', async (req, res) => {
    try {
      const { userId, origen_id, destino_id, monto, idempotencia, descripcion } = req.body || {};
      const before = await readSnapshot();
      let errorMessage = null;
      let rolledBack = false;
      try {
        await mc.transfer(
          userId,
          { origen_id, destino_id, monto, idempotencia, descripcion },
          async (...args) => {
            await financeService.movement(...args);
            throw new Error('EXCEPCION_TRANSACCIONAL_PRE_COMMIT');
          }
        );
      } catch (err) {
        errorMessage = err.message;
        rolledBack = true;
      }
      const after = await readSnapshot();
      return res.json({
        success: true,
        rolledBack,
        errorMessage,
        before,
        after,
        atomicityPreserved:
          before.total_cents === after.total_cents &&
          before.movimientos_activos === after.movimientos_activos &&
          before.transferencias === after.transferencias &&
          JSON.stringify(before.cuentas) === JSON.stringify(after.cuentas),
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  let server;
  harnessApp.post('/__harness/shutdown', (req, res) => {
    res.json({ success: true, pid: process.pid });
    setImmediate(async () => {
      try {
        await new Promise(resolve => server.close(() => resolve()));
      } finally {
        await db.pool.end().catch(() => {});
        process.exit(0);
      }
    });
  });

  // Interceptores de fallo controlado SOLO antes de backendApp en /api
  harnessApp.use('/api', async (req, res, next) => {
    if (faultState.mode === '503') {
      faultState.injected503Count += 1;
      return res.status(503).json({
        success: false,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Servicio temporalmente no disponible (ventana controlada REL-02).',
      });
    }
    if (faultState.mode === 'delay' && faultState.delayMs > 0) {
      faultState.injectedDelayCount += 1;
      await sleep(faultState.delayMs);
    }
    return next();
  });

  harnessApp.use(backendApp);

  server = harnessApp.listen(port, '127.0.0.1', () => {
    process.stdout.write(`HARNESS_READY ${JSON.stringify({ pid: process.pid, port, seedInfo })}\n`);
  });

  const gracefulExit = async () => {
    try {
      await new Promise(resolve => server.close(() => resolve()));
    } catch (_) {}
    await db.pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', gracefulExit);
  process.on('SIGTERM', gracefulExit);
}

// =====================================================================
// MODO ORQUESTADOR PADRE
// =====================================================================
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function spawnWorker({ tempDir, port, jwtSecret, refreshSecret, controlToken, initSeed }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--server-worker'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        DB_ENGINE: 'pglite',
        PGLITE_DATA_DIR: tempDir,
        PORT: String(port),
        JWT_SECRET: jwtSecret,
        REFRESH_JWT_SECRET: refreshSecret,
        HARNESS_CONTROL_TOKEN: controlToken,
        HARNESS_INIT_SEED: initSeed ? '1' : '0',
        AI_PROVIDER: 'disabled',
        FX_PROVIDER: 'off',
        APP_MODE: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolved = false;
    let stdoutBuf = '';
    let stderrBuf = '';

    child.stdout.on('data', chunk => {
      const text = chunk.toString('utf8');
      stdoutBuf += text;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('HARNESS_READY ')) {
          const payload = JSON.parse(line.slice('HARNESS_READY '.length));
          resolved = true;
          resolve({ child, ...payload });
        }
      }
    });

    child.stderr.on('data', chunk => {
      stderrBuf += chunk.toString('utf8');
    });

    child.once('exit', (code, signal) => {
      if (!resolved) {
        reject(new Error(`Worker salió antes de iniciar (code=${code}, signal=${signal}). stderr=${stderrBuf}`));
      }
    });
    child.once('error', err => {
      if (!resolved) reject(err);
    });
  });
}

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function runParent() {
  const startedAtIso = new Date().toISOString();
  const tempDir = path.join(os.tmpdir(), `af_bl1_fase2_${process.pid}`);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const jwtSecret = randomBytes(48).toString('hex');
  const refreshSecret = randomBytes(48).toString('hex');
  const controlToken = randomBytes(24).toString('hex');

  const logLines = [];
  const log = msg => {
    const line = `[${new Date().toISOString()}] ${msg}`;
    logLines.push(line);
    console.log(line);
  };

  let activeChild = null;
  let totalHttpRequests = 0;
  let setupAndProbeRequests = 0;
  let operationalSuccessCount = 0;
  let operationalLatenciesMs = [];
  const opStats = Object.fromEntries(
    OPERATIONAL_PROFILE.map(op => [
      op.id,
      {
        ...op,
        ejecuciones: 0,
        exitos: 0,
        fallos: 0,
        latencias_ms: [],
      },
    ])
  );

  let expectedTotalCents = 0;
  let movOpCounter = 0;
  let txOpCounter = 0;
  let op02Toggle = 0;
  let op05Toggle = 0;

  async function apiFetch(pathname, { method = 'GET', token, body, headers = {}, timeoutMs = 10000, isOperational = false } = {}) {
    totalHttpRequests += 1;
    if (!isOperational) setupAndProbeRequests += 1;
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const elapsedMs = performance.now() - t0;
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, ok: res.ok, json, text, elapsedMs };
  }

  async function harnessCall(pathname, { method = 'GET', body } = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        'x-harness-token': controlToken,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Harness ${pathname} HTTP ${res.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async function login() {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: {
        correo: METADATA.usuario_prueba.correo,
        password: METADATA.usuario_prueba.password,
      },
      isOperational: false,
    });
    if (res.status !== 200 || !res.json?.token) {
      throw new Error(`Login fallido HTTP ${res.status}: ${res.text}`);
    }
    return res.json.token;
  }

  async function executeOperation(opId, cycleNumber, stepIdx, token, seedInfo) {
    const stat = opStats[opId];
    stat.ejecuciones += 1;
    let res;
    if (opId === 'OP-01') {
      res = await apiFetch('/api/finanzas/panel', { token, isOperational: true });
      if (res.status !== 200) throw new Error(`OP-01 HTTP ${res.status}`);
    } else if (opId === 'OP-02') {
      const ruta = (op02Toggle++ % 2 === 0) ? '/api/finanzas/carteras' : '/api/finanzas/historial';
      res = await apiFetch(ruta, { token, isOperational: true });
      if (res.status !== 200) throw new Error(`OP-02 (${ruta}) HTTP ${res.status}`);
    } else if (opId === 'OP-03') {
      movOpCounter += 1;
      const isIngreso = movOpCounter % 2 === 1;
      const montoCents = isIngreso ? 200 : 100; // +$2.00 / -$1.00 => liquidez creciente y suma exacta
      const tipo = isIngreso ? 'INGRESO' : 'GASTO';
      const idemKey = `op03_c${cycleNumber}_s${stepIdx}_n${movOpCounter}`;
      res = await apiFetch('/api/movimientos', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idemKey },
        body: {
          tipo,
          monto: moneyFromCents(montoCents),
          categoria: 'Otros',
          cuenta_origen: 'Principal',
          descripcion: `${tipo === 'INGRESO' ? 'Ingreso' : 'Gasto'} operativo ciclo ${cycleNumber} nro ${movOpCounter}`,
          metodo_pago: 'EFECTIVO',
        },
        isOperational: true,
      });
      if (res.status !== 201) throw new Error(`OP-03 HTTP ${res.status}: ${res.text}`);
      expectedTotalCents += isIngreso ? montoCents : -montoCents;
    } else if (opId === 'OP-04') {
      txOpCounter += 1;
      const aToB = txOpCounter % 2 === 1;
      const idemKey = `op04_c${cycleNumber}_s${stepIdx}_n${txOpCounter}`;
      res = await apiFetch('/api/finanzas/transferencias', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idemKey },
        body: {
          origen_id: aToB ? seedInfo.principalId : seedInfo.ahorrosId,
          destino_id: aToB ? seedInfo.ahorrosId : seedInfo.principalId,
          monto: '5.00',
          idempotencia: idemKey,
          descripcion: `Transferencia operativa ciclo ${cycleNumber} nro ${txOpCounter}`,
        },
        isOperational: true,
      });
      if (res.status !== 200) throw new Error(`OP-04 HTTP ${res.status}: ${res.text}`);
      // Transferencia interna conserva total_cents invariante (+0).
    } else if (opId === 'OP-05') {
      const ruta = (op05Toggle++ % 2 === 0) ? '/api/finanzas/presupuestos' : '/api/health';
      res = await apiFetch(ruta, { token, isOperational: true });
      if (res.status !== 200) throw new Error(`OP-05 (${ruta}) HTTP ${res.status}`);
    } else {
      throw new Error(`Operación desconocida: ${opId}`);
    }

    stat.exitos += 1;
    stat.latencias_ms.push(res.elapsedMs);
    operationalLatenciesMs.push(res.elapsedMs);
    operationalSuccessCount += 1;
  }

  let tempDirRemoved = false;
  const incidentes = [];

  try {
    fs.mkdirSync(EVIDENCIAS_DIR, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });

    log('=========================================================================');
    log(`FASE 2 — CONFIABILIDAD, TOLERANCIA A FALLOS Y PERFIL OPERACIONAL`);
    log(`Línea base: ${METADATA.linea_base} | Responsable: ${METADATA.responsable} (${METADATA.correo})`);
    log(`Node.js: ${process.version} | OS: ${os.platform()} ${os.release()}`);
    log(`PGlite temporal en disco: ${tempDir}`);
    log(`Endpoint local: ${baseUrl}`);
    log('=========================================================================');

    const w1 = await spawnWorker({ tempDir, port, jwtSecret, refreshSecret, controlToken, initSeed: true });
    activeChild = w1.child;
    let seedInfo = w1.seedInfo;
    expectedTotalCents = seedInfo.initialTotalCents;
    let token = await login();
    log(`Worker #1 iniciado (PID=${w1.pid}). Seed listo: userId=${seedInfo.userId}, saldo_inicial=$${moneyFromCents(expectedTotalCents)} USD.`);

    // -----------------------------------------------------------------
    // CICLO 1 + REL-01 (RNF-04): Caída de proceso/puerto y reinicio en frío
    // -----------------------------------------------------------------
    {
      const seq = buildCycleSequence(CYCLE_QUOTAS[0]);
      const inicioOpIso = new Date().toISOString();
      const opStart = performance.now();
      for (let i = 0; i < seq.length; i += 1) {
        await executeOperation(seq[i], 1, i + 1, token, seedInfo);
      }
      const preCrashSnap = (await harnessCall('/__harness/snapshot')).data;
      if (preCrashSnap.total_cents !== expectedTotalCents) {
        throw new Error(`Desfase contable antes de REL-01: SQL=${preCrashSnap.total_cents} vs esperado=${expectedTotalCents}`);
      }

      const inicioFalloIso = new Date().toISOString();
      const faultStart = performance.now();
      const tiempoOperativoMs = faultStart - opStart;
      log(`[REL-01] Fin ventana operativa ciclo 1 (${seq.length} ops, ${tiempoOperativoMs.toFixed(2)} ms). Saldo pre-caída: $${preCrashSnap.total_decimal}. Induciendo caída de proceso PID=${activeChild.pid}...`);

      const deadPid = activeChild.pid;
      activeChild.kill('SIGTERM');
      await waitForExit(activeChild, 5000);
      activeChild = null;

      // Limpieza segura de lock huérfano SOLO dentro de tempDir tras confirmar salida del PID.
      const lockPath = path.join(tempDir, '.asistente.lock');
      let orphanLockRemoved = false;
      if (fs.existsSync(lockPath)) {
        let running = false;
        try {
          process.kill(deadPid, 0);
          running = true;
        } catch (err) {
          if (err.code === 'ESRCH') running = false;
        }
        if (!running) {
          fs.unlinkSync(lockPath);
          orphanLockRemoved = true;
        }
      }

      // Observar fallo real de conexión HTTP contra puerto caído.
      let falloRedObservado = null;
      try {
        await apiFetch('/api/health', { timeoutMs: 1500, isOperational: false });
      } catch (err) {
        falloRedObservado = `${err.name}: ${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}`;
      }
      if (!falloRedObservado) {
        throw new Error('REL-01: se esperaba fallo de red tras detener el worker HTTP.');
      }
      log(`[REL-01] Fallo real observado: ${falloRedObservado} | lock_huérfano_retirado=${orphanLockRemoved}`);

      // Reinicio en frío sobre la MISMA PGlite temporal en disco.
      const w2 = await spawnWorker({ tempDir, port, jwtSecret, refreshSecret, controlToken, initSeed: false });
      activeChild = w2.child;
      seedInfo = w2.seedInfo;

      let healthOk = false;
      let panelOk = false;
      let pollAttempts = 0;
      while ((!healthOk || !panelOk) && pollAttempts < 20) {
        pollAttempts += 1;
        try {
          const h = await apiFetch('/api/health', { timeoutMs: 2000, isOperational: false });
          healthOk = h.status === 200;
          const p = await apiFetch('/api/finanzas/panel', { token, timeoutMs: 2000, isOperational: false });
          panelOk = p.status === 200;
        } catch (_) {
          await sleep(100);
        }
      }
      if (!healthOk || !panelOk) {
        throw new Error(`REL-01: recuperación HTTP incompleta (healthOk=${healthOk}, panelOk=${panelOk}).`);
      }

      const postRecoverySnap = (await harnessCall('/__harness/snapshot')).data;
      const finRecIso = new Date().toISOString();
      const recEnd = performance.now();
      const tiempoRecuperacionMs = recEnd - faultStart;
      const integrityOk =
        postRecoverySnap.total_cents === preCrashSnap.total_cents &&
        postRecoverySnap.movimientos_activos === preCrashSnap.movimientos_activos &&
        postRecoverySnap.transferencias === preCrashSnap.transferencias;
      if (!integrityOk) {
        throw new Error(`REL-01: integridad alterada tras reinicio en frío.`);
      }

      log(`[REL-01] Recuperado en frío (PID=${w2.pid}, intentos=${pollAttempts}, ${tiempoRecuperacionMs.toFixed(2)} ms). Saldo persistido intacto: $${postRecoverySnap.total_decimal}.`);

      incidentes.push({
        incidente_id: 'REL-01',
        requisito: 'RNF-04',
        escenario: 'Caída de proceso/puerto HTTP y reinicio en frío sobre PGlite persistida',
        inicio_operacion_iso: inicioOpIso,
        inicio_fallo_iso: inicioFalloIso,
        fin_recuperacion_iso: finRecIso,
        tiempo_operativo_ms: round(tiempoOperativoMs, 3),
        tiempo_recuperacion_ms: round(tiempoRecuperacionMs, 3),
        ciclo_total_ms: round(tiempoOperativoMs + tiempoRecuperacionMs, 3),
        error_origen: 'Terminación abrupta (SIGTERM) del proceso servidor HTTP que libera el puerto TCP',
        defecto_latente: orphanLockRemoved
          ? 'Ausencia de supervisión automática de proceso (restart policy) y archivo .asistente.lock residual en parada forzada'
          : 'Ausencia de supervisión automática de proceso (restart policy) ante caída súbita del runtime Node.js',
        fallo_observado: falloRedObservado,
        integridad_datos: `INTACTA (pre=$${preCrashSnap.total_decimal}, post=$${postRecoverySnap.total_decimal}, movs=${postRecoverySnap.movimientos_activos}, txs=${postRecoverySnap.transferencias})`,
        detalles_tecnicos: {
          pid_caido: deadPid,
          pid_recuperado: w2.pid,
          intentos_sondeo: pollAttempts,
          lock_huerfano_retirado: orphanLockRemoved,
          ops_ciclo: seq.length,
        },
      });
    }

    // -----------------------------------------------------------------
    // CICLO 2 + REL-02 (RNF-05): Indisponibilidad temporal HTTP 503
    // -----------------------------------------------------------------
    {
      const seq = buildCycleSequence(CYCLE_QUOTAS[1]);
      const inicioOpIso = new Date().toISOString();
      const opStart = performance.now();
      for (let i = 0; i < seq.length; i += 1) {
        await executeOperation(seq[i], 2, i + 1, token, seedInfo);
      }
      const inicioFalloIso = new Date().toISOString();
      const faultStart = performance.now();
      const tiempoOperativoMs = faultStart - opStart;
      log(`[REL-02] Fin ventana operativa ciclo 2 (${seq.length} ops, ${tiempoOperativoMs.toFixed(2)} ms). Activando ventana HTTP 503...`);

      await harnessCall('/__harness/fault', { method: 'POST', body: { mode: '503' } });
      const failRes = await apiFetch('/api/finanzas/panel', { token, isOperational: false });
      if (failRes.status !== 503) {
        throw new Error(`REL-02: se esperaba HTTP 503 y se recibió ${failRes.status}`);
      }
      log(`[REL-02] Fallo real observado: HTTP ${failRes.status} (${failRes.json?.code || 'SERVICE_UNAVAILABLE'}) en ${failRes.elapsedMs.toFixed(2)} ms.`);

      await harnessCall('/__harness/fault', { method: 'POST', body: { mode: 'none' } });
      const h = await apiFetch('/api/health', { isOperational: false });
      const p = await apiFetch('/api/finanzas/panel', { token, isOperational: false });
      if (h.status !== 200 || p.status !== 200) {
        throw new Error(`REL-02: recuperación fallida (health=${h.status}, panel=${p.status}).`);
      }

      const finRecIso = new Date().toISOString();
      const recEnd = performance.now();
      const tiempoRecuperacionMs = recEnd - faultStart;
      const snap = (await harnessCall('/__harness/snapshot')).data;
      if (snap.total_cents !== expectedTotalCents) {
        throw new Error(`REL-02: desfase contable SQL=${snap.total_cents} vs esperado=${expectedTotalCents}`);
      }

      log(`[REL-02] Servicio restaurado (health=200, panel=200, ${tiempoRecuperacionMs.toFixed(2)} ms). Saldo íntegro: $${snap.total_decimal}.`);

      incidentes.push({
        incidente_id: 'REL-02',
        requisito: 'RNF-05',
        escenario: 'Indisponibilidad temporal de servicio (HTTP 503 Service Unavailable)',
        inicio_operacion_iso: inicioOpIso,
        inicio_fallo_iso: inicioFalloIso,
        fin_recuperacion_iso: finRecIso,
        tiempo_operativo_ms: round(tiempoOperativoMs, 3),
        tiempo_recuperacion_ms: round(tiempoRecuperacionMs, 3),
        ciclo_total_ms: round(tiempoOperativoMs + tiempoRecuperacionMs, 3),
        error_origen: 'Activación de ventana de mantenimiento/degradación que corta el despacho hacia /api/*',
        defecto_latente: 'Sin mecanismo de failover/réplica ni circuit breaker en el cliente para degradación elegante',
        fallo_observado: `HTTP 503 SERVICE_UNAVAILABLE en GET /api/finanzas/panel (${round(failRes.elapsedMs, 2)} ms)`,
        integridad_datos: `INTACTA (saldo=$${snap.total_decimal}, movs=${snap.movimientos_activos}, txs=${snap.transferencias})`,
        detalles_tecnicos: {
          http_fallo: failRes.status,
          latencia_fallo_ms: round(failRes.elapsedMs, 3),
          http_health_recuperacion: h.status,
          http_panel_recuperacion: p.status,
          ops_ciclo: seq.length,
        },
      });
    }

    // -----------------------------------------------------------------
    // CICLO 3 + REL-03 (RNF-06): Saturación/latencia y timeout real
    // -----------------------------------------------------------------
    {
      const seq = buildCycleSequence(CYCLE_QUOTAS[2]);
      const inicioOpIso = new Date().toISOString();
      const opStart = performance.now();
      for (let i = 0; i < seq.length; i += 1) {
        await executeOperation(seq[i], 3, i + 1, token, seedInfo);
      }
      const inicioFalloIso = new Date().toISOString();
      const faultStart = performance.now();
      const tiempoOperativoMs = faultStart - opStart;
      log(`[REL-03] Fin ventana operativa ciclo 3 (${seq.length} ops, ${tiempoOperativoMs.toFixed(2)} ms). Induciendo latencia 600 ms vs AbortSignal.timeout(300)...`);

      await harnessCall('/__harness/fault', { method: 'POST', body: { mode: 'delay', delayMs: 600 } });
      let timeoutObserved = null;
      const tOut0 = performance.now();
      try {
        await apiFetch('/api/finanzas/panel', { token, timeoutMs: 300, isOperational: false });
      } catch (err) {
        timeoutObserved = `${err.name}: ${err.message}`;
      }
      const timeoutElapsedMs = performance.now() - tOut0;
      if (!timeoutObserved) {
        throw new Error('REL-03: se esperaba TimeoutError real con retardo 600 ms y timeout 300 ms.');
      }
      log(`[REL-03] Timeout real observado en ${timeoutElapsedMs.toFixed(2)} ms: ${timeoutObserved}`);

      await harnessCall('/__harness/fault', { method: 'POST', body: { mode: 'none', delayMs: 0 } });
      const recoveryRes = await apiFetch('/api/finanzas/panel', { token, timeoutMs: 2000, isOperational: false });
      if (recoveryRes.status !== 200) {
        throw new Error(`REL-03: recuperación fallida HTTP ${recoveryRes.status}`);
      }

      const finRecIso = new Date().toISOString();
      const recEnd = performance.now();
      const tiempoRecuperacionMs = recEnd - faultStart;
      const snap = (await harnessCall('/__harness/snapshot')).data;
      if (snap.total_cents !== expectedTotalCents) {
        throw new Error(`REL-03: desfase contable SQL=${snap.total_cents} vs esperado=${expectedTotalCents}`);
      }

      log(`[REL-03] Latencia normalizada (HTTP ${recoveryRes.status} en ${recoveryRes.elapsedMs.toFixed(2)} ms, rec_total=${tiempoRecuperacionMs.toFixed(2)} ms). Saldo íntegro: $${snap.total_decimal}.`);

      incidentes.push({
        incidente_id: 'REL-03',
        requisito: 'RNF-06',
        escenario: 'Saturación/latencia inducida (600 ms) y timeout real de cliente (300 ms)',
        inicio_operacion_iso: inicioOpIso,
        inicio_fallo_iso: inicioFalloIso,
        fin_recuperacion_iso: finRecIso,
        tiempo_operativo_ms: round(tiempoOperativoMs, 3),
        tiempo_recuperacion_ms: round(tiempoRecuperacionMs, 3),
        ciclo_total_ms: round(tiempoOperativoMs + tiempoRecuperacionMs, 3),
        error_origen: 'Retardo de 600 ms en la capa HTTP/servicio que supera el umbral de espera del cliente (300 ms)',
        defecto_latente: 'Ausencia de bulkhead/timeout server-side configurable por endpoint y política de backoff en el cliente',
        fallo_observado: `${timeoutObserved} (${round(timeoutElapsedMs, 2)} ms)`,
        integridad_datos: `INTACTA (saldo=$${snap.total_decimal}, movs=${snap.movimientos_activos}, txs=${snap.transferencias})`,
        detalles_tecnicos: {
          retardo_inducido_ms: 600,
          timeout_cliente_ms: 300,
          tiempo_hasta_timeout_ms: round(timeoutElapsedMs, 3),
          http_recuperacion: recoveryRes.status,
          latencia_recuperacion_ms: round(recoveryRes.elapsedMs, 3),
          ops_ciclo: seq.length,
        },
      });
    }

    // -----------------------------------------------------------------
    // CICLO 4 + REL-04 (RF-06, RNF-12): Excepción transaccional pre-commit y recuperación idempotente
    // -----------------------------------------------------------------
    {
      const seq = buildCycleSequence(CYCLE_QUOTAS[3]);
      const inicioOpIso = new Date().toISOString();
      const opStart = performance.now();
      for (let i = 0; i < seq.length; i += 1) {
        await executeOperation(seq[i], 4, i + 1, token, seedInfo);
      }
      const inicioFalloIso = new Date().toISOString();
      const faultStart = performance.now();
      const tiempoOperativoMs = faultStart - opStart;
      log(`[REL-04] Fin ventana operativa ciclo 4 (${seq.length} ops, ${tiempoOperativoMs.toFixed(2)} ms). Induciendo excepción transaccional pre-commit en mc.transfer...`);

      const txKey = `rel04_tx_fault_${process.pid}_${Date.now()}`;
      const faultPayload = {
        userId: seedInfo.userId,
        origen_id: seedInfo.principalId,
        destino_id: seedInfo.ahorrosId,
        monto: '25.00',
        idempotencia: txKey,
        descripcion: 'Transferencia de prueba rollback y recuperacion idempotente',
      };

      const txFault = await harnessCall('/__harness/induce-tx-fault', {
        method: 'POST',
        body: faultPayload,
      });
      if (!txFault.rolledBack || !txFault.atomicityPreserved) {
        throw new Error(`REL-04: rollback atómico falló: ${JSON.stringify(txFault)}`);
      }
      log(`[REL-04] Excepción pre-commit capturada: "${txFault.errorMessage}". Atomicidad preservada (saldo=$${txFault.after.total_decimal}, movs=${txFault.after.movimientos_activos}).`);

      // Consultar estado de operación tras rollback
      const statusBeforeRetry = await apiFetch(`/api/finanzas/operaciones/${txKey}`, { token, isOperational: false });
      if (statusBeforeRetry.status !== 200 || statusBeforeRetry.json?.data?.confirmada !== false) {
        throw new Error(`REL-04: se esperaba confirmada=false antes del reintento, obtenido: ${statusBeforeRetry.text}`);
      }

      // Reintento real por HTTP con la misma Idempotency-Key + duplicado inmediato para validar idempotencia.
      const retry1 = await apiFetch('/api/finanzas/transferencias', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': txKey },
        body: {
          origen_id: seedInfo.principalId,
          destino_id: seedInfo.ahorrosId,
          monto: '25.00',
          idempotencia: txKey,
          descripcion: 'Transferencia de prueba rollback y recuperacion idempotente',
        },
        isOperational: false,
      });
      const retry2 = await apiFetch('/api/finanzas/transferencias', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': txKey },
        body: {
          origen_id: seedInfo.principalId,
          destino_id: seedInfo.ahorrosId,
          monto: '25.00',
          idempotencia: txKey,
          descripcion: 'Transferencia de prueba rollback y recuperacion idempotente',
        },
        isOperational: false,
      });
      const statusAfterRetry = await apiFetch(`/api/finanzas/operaciones/${txKey}`, { token, isOperational: false });

      if (retry1.status !== 200 || retry2.status !== 200) {
        throw new Error(`REL-04: reintentos fallidos (${retry1.status}, ${retry2.status}).`);
      }
      if (retry1.json?.data?.repetido !== false || retry2.json?.data?.repetido !== true) {
        throw new Error(`REL-04: idempotencia incorrecta (r1=${retry1.text}, r2=${retry2.text}).`);
      }
      if (statusAfterRetry.json?.data?.confirmada !== true) {
        throw new Error(`REL-04: se esperaba confirmada=true tras reintento.`);
      }

      const afterRetrySnap = (await harnessCall('/__harness/snapshot')).data;
      const finRecIso = new Date().toISOString();
      const recEnd = performance.now();
      const tiempoRecuperacionMs = recEnd - faultStart;

      const expectedMovs = txFault.before.movimientos_activos + 1;
      const expectedTxs = txFault.before.transferencias + 1;
      const principalBefore = txFault.before.cuentas.find(c => c.id === seedInfo.principalId).saldo_cents;
      const ahorrosBefore = txFault.before.cuentas.find(c => c.id === seedInfo.ahorrosId).saldo_cents;
      const principalAfter = afterRetrySnap.cuentas.find(c => c.id === seedInfo.principalId).saldo_cents;
      const ahorrosAfter = afterRetrySnap.cuentas.find(c => c.id === seedInfo.ahorrosId).saldo_cents;
      const singleEffect =
        afterRetrySnap.total_cents === expectedTotalCents &&
        afterRetrySnap.movimientos_activos === expectedMovs &&
        afterRetrySnap.transferencias === expectedTxs &&
        principalAfter === principalBefore - 2500 &&
        ahorrosAfter === ahorrosBefore + 2500;

      if (!singleEffect) {
        throw new Error(`REL-04: doble o nulo efecto contable tras reintento idempotente.`);
      }

      log(`[REL-04] Recuperación idempotente verificada (1 sola aplicación de $25.00, r1.repetido=false, r2.repetido=true, confirmada=true, ${tiempoRecuperacionMs.toFixed(2)} ms).`);

      incidentes.push({
        incidente_id: 'REL-04',
        requisito: 'RF-06 / RNF-12',
        escenario: 'Excepción transaccional antes de COMMIT con rollback atómico y reintento idempotente',
        inicio_operacion_iso: inicioOpIso,
        inicio_fallo_iso: inicioFalloIso,
        fin_recuperacion_iso: finRecIso,
        tiempo_operativo_ms: round(tiempoOperativoMs, 3),
        tiempo_recuperacion_ms: round(tiempoRecuperacionMs, 3),
        ciclo_total_ms: round(tiempoOperativoMs + tiempoRecuperacionMs, 3),
        error_origen: 'Excepción EXCEPCION_TRANSACCIONAL_PRE_COMMIT lanzada dentro de mc.transfer tras insertar movimiento y antes de COMMIT',
        defecto_latente: 'Riesgo de estado inconsistente o doble débito si la operación careciera de transacción ACID e Idempotency-Key',
        fallo_observado: `Aborto transaccional (${txFault.errorMessage}) revertido por ROLLBACK; confirmada=false antes del reintento`,
        integridad_datos: `INTACTA (rollback_exacto=true, 1_aplicacion_de_25.00=true, total=$${afterRetrySnap.total_decimal}, movs=${afterRetrySnap.movimientos_activos}, txs=${afterRetrySnap.transferencias})`,
        detalles_tecnicos: {
          clave_idempotencia: txKey,
          atomicidad_rollback: txFault.atomicityPreserved,
          confirmada_pre_reintento: statusBeforeRetry.json.data.confirmada,
          confirmada_post_reintento: statusAfterRetry.json.data.confirmada,
          reintento_1_repetido: retry1.json.data.repetido,
          reintento_2_repetido: retry2.json.data.repetido,
          principal_delta_cents: principalAfter - principalBefore,
          ahorros_delta_cents: ahorrosAfter - ahorrosBefore,
          ops_ciclo: seq.length,
        },
      });
    }

    // -----------------------------------------------------------------
    // VERIFICACIÓN FINAL DE INTEGRIDAD Y CÁLCULOS MATEMÁTICOS
    // -----------------------------------------------------------------
    const finalSnap = (await harnessCall('/__harness/snapshot')).data;
    const integrityExact = finalSnap.total_cents === expectedTotalCents;
    if (!integrityExact) {
      throw new Error(`Integridad final fallida: SQL=${finalSnap.total_cents} vs esperado=${expectedTotalCents}`);
    }

    // Apagado ordenado del worker antes de limpiar carpeta temporal.
    try {
      await harnessCall('/__harness/shutdown', { method: 'POST' });
    } catch (_) {}
    if (activeChild) {
      await waitForExit(activeChild, 5000);
      if (activeChild.exitCode === null && activeChild.signalCode === null) {
        activeChild.kill('SIGTERM');
        await waitForExit(activeChild, 3000);
      }
      activeChild = null;
    }

    const totalOpMs = incidentes.reduce((sum, x) => sum + x.tiempo_operativo_ms, 0);
    const totalRecMs = incidentes.reduce((sum, x) => sum + x.tiempo_recuperacion_ms, 0);
    const mttfMs = totalOpMs / incidentes.length;
    const mttrMs = totalRecMs / incidentes.length;
    const mtbfMs = mttfMs + mttrMs;

    // Disponibilidad estacionaria operativa real: MTTF / (MTTF + MTTR) === T_op_total / (T_op_total + T_rec_total)
    const disponibilidadOperativaRatio = mttfMs / (mttfMs + mttrMs);
    const disponibilidadOperativaPct = disponibilidadOperativaRatio * 100;
    // Fórmula referencial solicitada explícitamente en guía: MTBF / (MTBF + MTTR)
    const disponibilidadFormulaGuiaRatio = mtbfMs / (mtbfMs + mttrMs);
    const disponibilidadFormulaGuiaPct = disponibilidadFormulaGuiaRatio * 100;

    const sortedLatencies = [...operationalLatenciesMs].sort((a, b) => a - b);
    const p50Ms = percentile(sortedLatencies, 50);
    const p95Ms = percentile(sortedLatencies, 95);
    const minMs = sortedLatencies[0] || 0;
    const maxMs = sortedLatencies[sortedLatencies.length - 1] || 0;
    const avgMs = sortedLatencies.reduce((a, b) => a + b, 0) / (sortedLatencies.length || 1);

    // Verificar trazabilidad <= 2 casos por requisito
    const reqCounts = {};
    const registerReq = (reqCode, caseId) => {
      if (!reqCounts[reqCode]) reqCounts[reqCode] = [];
      reqCounts[reqCode].push(caseId);
    };
    for (const op of OPERATIONAL_PROFILE) {
      registerReq(op.requisito, op.id);
    }
    for (const inc of incidentes) {
      for (const part of inc.requisito.split('/').map(s => s.trim())) {
        registerReq(part, inc.incidente_id);
      }
    }
    const maxCasesPerReq = Math.max(...Object.values(reqCounts).map(list => list.length));
    if (maxCasesPerReq > 2) {
      throw new Error(`Violación de regla de trazabilidad: requisito con >2 casos: ${JSON.stringify(reqCounts)}`);
    }

    const perfilObservado = OPERATIONAL_PROFILE.map(op => {
      const s = opStats[op.id];
      const latSorted = [...s.latencias_ms].sort((a, b) => a - b);
      const pesoObservado = s.ejecuciones / operationalSuccessCount;
      return {
        id: op.id,
        nombre: op.nombre,
        metodo: op.metodo,
        ruta: op.ruta,
        requisito: op.requisito,
        criticidad: op.criticidad,
        peso_teorico: op.peso_teorico,
        peso_observado: round(pesoObservado, 4),
        desviacion_peso: round(pesoObservado - op.peso_teorico, 4),
        ejecuciones: s.ejecuciones,
        exitos: s.exitos,
        fallos: s.fallos,
        latencia_p50_ms: round(percentile(latSorted, 50), 3),
        latencia_p95_ms: round(percentile(latSorted, 95), 3),
        latencia_media_ms: round(s.latencias_ms.reduce((a, b) => a + b, 0) / (s.latencias_ms.length || 1), 3),
      };
    });

    // Generar CSV de registro de fallos
    const csvHeader = [
      'incidente_id',
      'requisito',
      'escenario',
      'inicio_operacion_iso',
      'inicio_fallo_iso',
      'fin_recuperacion_iso',
      'tiempo_operativo_ms',
      'tiempo_recuperacion_ms',
      'ciclo_total_ms',
      'error_origen',
      'defecto_latente',
      'fallo_observado',
      'integridad_datos',
    ].join(',');
    const csvRows = incidentes.map(inc => [
      inc.incidente_id,
      inc.requisito,
      inc.escenario,
      inc.inicio_operacion_iso,
      inc.inicio_fallo_iso,
      inc.fin_recuperacion_iso,
      inc.tiempo_operativo_ms,
      inc.tiempo_recuperacion_ms,
      inc.ciclo_total_ms,
      inc.error_origen,
      inc.defecto_latente,
      inc.fallo_observado,
      inc.integridad_datos,
    ].map(csvCell).join(','));
    const csvContent = `${csvHeader}\n${csvRows.join('\n')}\n`;
    const csvPath = path.join(EVIDENCIAS_DIR, 'fase2_registro_fallos.csv');
    fs.writeFileSync(csvPath, csvContent, 'utf8');

    // Eliminar carpeta temporal de PGlite en disco y registrar resultado real
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    tempDirRemoved = !fs.existsSync(tempDir);

    const finishedAtIso = new Date().toISOString();
    log('-------------------------------------------------------------------------');
    log(`RESUMEN FINAL DE MÉTRICAS (valores reales medidos):`);
    log(`  Solicitudes HTTP totales:          ${totalHttpRequests} (operacionales=${operationalSuccessCount}, setup/sondas=${setupAndProbeRequests})`);
    log(`  Tiempo operativo total:            ${round(totalOpMs, 3)} ms (${round(totalOpMs / 1000, 4)} s)`);
    log(`  Tiempo recuperación total:         ${round(totalRecMs, 3)} ms (${round(totalRecMs / 1000, 4)} s)`);
    log(`  MTTF:                              ${round(mttfMs, 3)} ms (${round(mttfMs / 1000, 4)} s)`);
    log(`  MTTR:                              ${round(mttrMs, 3)} ms (${round(mttrMs / 1000, 4)} s)`);
    log(`  MTBF (MTTF + MTTR):                ${round(mtbfMs, 3)} ms (${round(mtbfMs / 1000, 4)} s)`);
    log(`  Disponibilidad operativa:          ${round(disponibilidadOperativaPct, 4)}%  [MTTF / (MTTF + MTTR)]`);
    log(`  Disponibilidad (fórmula guía):     ${round(disponibilidadFormulaGuiaPct, 4)}%  [MTBF / (MTBF + MTTR)]`);
    log(`  Latencia HTTP P50 / P95 / Media:   ${round(p50Ms, 3)} ms / ${round(p95Ms, 3)} ms / ${round(avgMs, 3)} ms (min=${round(minMs, 3)}, max=${round(maxMs, 3)})`);
    log(`  Integridad contable SQL final:     EXACTA ($${finalSnap.total_decimal} USD == esperado $${moneyFromCents(expectedTotalCents)} USD)`);
    log(`  Movimientos activos / Transfs.:    ${finalSnap.movimientos_activos} / ${finalSnap.transferencias} | Solicitudes idemp.: ${finalSnap.solicitudes_idempotencia}`);
    log(`  Máx. casos por requisito:          ${maxCasesPerReq} (límite <= 2)`);
    log(`  Carpeta temporal eliminada:        ${tempDirRemoved}`);
    log('=========================================================================');

    const resumenJson = {
      metadatos: {
        linea_base: METADATA.linea_base,
        fase: METADATA.fase,
        responsable: METADATA.responsable,
        correo: METADATA.correo,
        inicio_iso: startedAtIso,
        fin_iso: finishedAtIso,
        entorno: {
          node: process.version,
          plataforma: `${os.platform()} ${os.release()}`,
          motor_bd: 'PGlite temporal en disco (real, aislada)',
          carpeta_temporal_eliminada: tempDirRemoved,
          limite_global_api: '300 req / 15 min por instancia Express',
        },
      },
      resumen_ejecucion: {
        ciclos_operativos: incidentes.length,
        incidentes_inducidos: incidentes.length,
        solicitudes_http_totales: totalHttpRequests,
        solicitudes_operacionales: operationalSuccessCount,
        solicitudes_setup_y_sondas: setupAndProbeRequests,
        tasa_exito_operacional_pct: 100.0,
        max_casos_por_requisito: maxCasesPerReq,
        trazabilidad_requisitos: reqCounts,
      },
      formulas: {
        MTTF: 'sum(tiempo_operativo_ms) / n',
        MTTR: 'sum(tiempo_recuperacion_ms) / n',
        MTBF: 'MTTF + MTTR',
        disponibilidad_operativa_pct: '100 * (T_op_total / (T_op_total + T_rec_total)) == 100 * (MTTF / (MTTF + MTTR))',
        disponibilidad_formula_guia_pct: '100 * (MTBF / (MTBF + MTTR))',
        nota_metodologica:
          'En ingeniería de confiabilidad estacionaria (cuando MTBF = MTTF + MTTR en sistemas reparables), la disponibilidad real es A = MTTF / (MTTF + MTTR) = T_op / (T_op + T_rec). Cuando un texto define MTBF como el tiempo medio operativo entre fallos sucesivos (sin incluir MTTR), se escribe MTBF / (MTBF + MTTR). Se reportan ambos valores explícitamente para total rigor teórico y alineación con la guía de cátedra.',
      },
      metricas: {
        tiempo_operativo_total_ms: round(totalOpMs, 3),
        tiempo_operativo_total_s: round(totalOpMs / 1000, 4),
        tiempo_recuperacion_total_ms: round(totalRecMs, 3),
        tiempo_recuperacion_total_s: round(totalRecMs / 1000, 4),
        mttf_ms: round(mttfMs, 3),
        mttf_s: round(mttfMs / 1000, 4),
        mttr_ms: round(mttrMs, 3),
        mttr_s: round(mttrMs / 1000, 4),
        mtbf_ms: round(mtbfMs, 3),
        mtbf_s: round(mtbfMs / 1000, 4),
        disponibilidad_operativa_pct: round(disponibilidadOperativaPct, 4),
        disponibilidad_formula_guia_pct: round(disponibilidadFormulaGuiaPct, 4),
        latencia_http_exitosa: {
          muestras: sortedLatencies.length,
          min_ms: round(minMs, 3),
          p50_ms: round(p50Ms, 3),
          p95_ms: round(p95Ms, 3),
          media_ms: round(avgMs, 3),
          max_ms: round(maxMs, 3),
        },
      },
      perfil_operacional: perfilObservado,
      incidentes: incidentes.map(inc => ({
        incidente_id: inc.incidente_id,
        requisito: inc.requisito,
        escenario: inc.escenario,
        inicio_operacion_iso: inc.inicio_operacion_iso,
        inicio_fallo_iso: inc.inicio_fallo_iso,
        fin_recuperacion_iso: inc.fin_recuperacion_iso,
        tiempo_operativo_ms: inc.tiempo_operativo_ms,
        tiempo_recuperacion_ms: inc.tiempo_recuperacion_ms,
        ciclo_total_ms: inc.ciclo_total_ms,
        cadena_error_defecto_fallo: {
          error: inc.error_origen,
          defecto: inc.defecto_latente,
          fallo: inc.fallo_observado,
        },
        integridad_datos: inc.integridad_datos,
        detalles_tecnicos: inc.detalles_tecnicos,
      })),
      integridad_contable_final: {
        verificada: integrityExact,
        saldo_esperado_cents: expectedTotalCents,
        saldo_esperado_usd: moneyFromCents(expectedTotalCents),
        saldo_sql_cents: finalSnap.total_cents,
        saldo_sql_usd: finalSnap.total_decimal,
        desfase_cents: finalSnap.total_cents - expectedTotalCents,
        cuentas_finales: finalSnap.cuentas,
        movimientos_activos: finalSnap.movimientos_activos,
        transferencias: finalSnap.transferencias,
        solicitudes_idempotencia: finalSnap.solicitudes_idempotencia,
        eventos_auditoria: finalSnap.eventos_auditoria,
      },
      interpretacion_impacto: {
        disponibilidad_y_perfil:
          'Los flujos de lectura crítica (OP-01 panel multidivisa 35% y OP-02 carteras/historial 25%) concentran el 60% del tráfico operacional y son los más sensibles a indisponibilidad HTTP (REL-02) y degradación de latencia (REL-03).',
        resiliencia_procesos:
          'El reinicio en frío sobre PGlite en disco (REL-01) domina el MTTR respecto a fallos de aplicación, demostrando que la persistencia ACID evita pérdida de datos pero evidencia la necesidad de supervisión de procesos en despliegue productivo (Render/PostgreSQL).',
        consistencia_transaccional:
          'La combinación de transacciones SQL (ROLLBACK automático en REL-04), bloqueos por usuario/cartera y claves de idempotencia (solicitudes + fin_transferencias) garantiza exactamente una aplicación contable al centavo incluso ante excepciones pre-commit y reintentos duplicados.',
        recomendaciones_bl2: [
          'Configurar política de reinicio automático, healthchecks y alertas de latencia P95 en despliegue productivo.',
          'Agregar timeouts diferenciados y backoff exponencial con jitter en clientes web y móvil (respetando Idempotency-Key).',
          'Mantener pruebas de inyección de fallos transaccionales en CI como compuerta previa a BL2.',
        ],
      },
    };

    const jsonPath = path.join(EVIDENCIAS_DIR, 'fase2_confiabilidad_resumen.json');
    fs.writeFileSync(jsonPath, JSON.stringify(resumenJson, null, 2) + '\n', 'utf8');

    const txtPath = path.join(EVIDENCIAS_DIR, 'fase2_confiabilidad_ejecucion.txt');
    fs.writeFileSync(txtPath, logLines.join('\n') + '\n', 'utf8');
  } finally {
    if (activeChild) {
      try {
        activeChild.kill('SIGTERM');
        await waitForExit(activeChild, 3000);
      } catch (_) {}
      activeChild = null;
    }
    if (fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch (_) {}
    }
  }
}

if (process.argv.includes('--server-worker')) {
  runServerWorker().catch(err => {
    console.error('[server-worker] ERROR:', err);
    process.exit(1);
  });
} else {
  runParent().catch(err => {
    console.error('[fase2-confiabilidad] ERROR:', err);
    process.exit(1);
  });
}
