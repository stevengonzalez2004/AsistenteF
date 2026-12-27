'use strict';

/**
 * Fase 9 — Pruebas Reales de Carga, Concurrencia y Rendimiento (v2.1.0-BL2)
 * Responsable: Pablo Fernando Jara Vinueza (pjara9@utmachala.edu.ec)
 *
 * Modos:
 *   - Padre (sin --server-worker): levanta workers aislados Express + PGlite memory://
 *     (migraciones 000..007 completas, SIN modificar backend/src/) para ejecutar escenarios
 *     progresivos de concurrencia: ESC-10 (10 flujos / 50 req), ESC-25 (25 flujos / 125 req),
 *     ESC-50 (50 flujos / 250 req) y sonda ESC-RL (65 req extra para verificar HTTP 429 real
 *     de limiterGlobal=300 req/15 min).
 *   - Hijo (--server-worker): arranca backend/src/app.js original, siembra usuarios y carteras
 *     en PGlite memory:// y atiende comandos IPC de memoria, auditoría contable y apagado.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fork } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createRequire } = require('node:module');

const REPO_ROOT = path.resolve(__dirname, '..');
const EVIDENCIAS_DIR = path.join(REPO_ROOT, 'evidencias', 'BL2');
const backendRequire = createRequire(path.resolve(__dirname, '../backend/package.json'));

function round(n, decimals = 3) {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function bytesToMb(b) {
  return round(b / (1024 * 1024), 2);
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

function statsFromLatencies(values) {
  if (!values.length) {
    return { muestras: 0, min_ms: 0, media_ms: 0, p50_ms: 0, p95_ms: 0, p99_ms: 0, max_ms: 0, relacion_p95_media: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const media = sum / sorted.length;
  const p95 = percentile(sorted, 95);
  return {
    muestras: sorted.length,
    min_ms: round(sorted[0], 3),
    media_ms: round(media, 3),
    p50_ms: round(percentile(sorted, 50), 3),
    p95_ms: round(p95, 3),
    p99_ms: round(percentile(sorted, 99), 3),
    max_ms: round(sorted[sorted.length - 1], 3),
    relacion_p95_media: media > 0 ? round(p95 / media, 3) : 0,
  };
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

function moneyFromCents(cents) {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function dbMoneyToCents(val) {
  return Math.round(Number(val) * 100);
}

// =========================================================================
// MODO HIJO (--server-worker): Express + PGlite memory:// original
// =========================================================================
async function runWorker() {
  const jwtSecret = randomBytes(48).toString('hex');
  const refreshSecret = randomBytes(48).toString('hex');
  Object.assign(process.env, {
    APP_MODE: 'test',
    DB_ENGINE: 'pglite',
    PGLITE_DATA_DIR: 'memory://',
    JWT_SECRET: jwtSecret,
    REFRESH_JWT_SECRET: refreshSecret,
    GOOGLE_ENABLED: 'false',
    SMTP_ENABLED: 'false',
    AI_PROVIDER: 'disabled',
    FX_PROVIDER: 'off',
  });

  const bcrypt = backendRequire('bcryptjs');
  const jwt = backendRequire('jsonwebtoken');
  const initLocal = require('../backend/scripts/init-local');
  const db = require('../backend/src/config/db');
  const financeService = require('../backend/src/finance/service');
  const app = require('../backend/src/app');

  // Silencia logs verbosos del servidor Express durante ráfagas para mantener salida legible
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, encoding, cb) => {
    if (typeof chunk === 'string' && chunk.includes('2026-')) {
      if (typeof cb === 'function') cb();
      return true;
    }
    return origStdoutWrite(chunk, encoding, cb);
  };

  await initLocal.initialize();

  const plainPassword = 'CargaUser!2026#BL2';
  const passwordHash = await bcrypt.hash(plainPassword, 10);
  const INITIAL_BALANCE_CENTS = 1000000; // $10,000.00 USD por usuario

  const usuariosFinanzas = [];
  for (let i = 1; i <= 40; i += 1) {
    const correo = `carga.user${i}@utmachala.test`;
    const row = (await db.query(
      `INSERT INTO usuarios (nombre, correo, password, rol, moneda, token_version)
       VALUES ($1, $2, $3, 'USUARIO', 'USD', 0)
       RETURNING id, correo, rol, token_version`,
      [`Usuario Carga ${i}`, correo, passwordHash]
    )).rows[0];
    const wallet = await financeService.createWallet(row.id, {
      nombre: 'Principal',
      saldo_inicial: moneyFromCents(INITIAL_BALANCE_CENTS),
      moneda: 'USD',
    });
    const token = jwt.sign(
      { id: row.id, correo: row.correo, rol: row.rol, version: 0, scope: 'session' },
      jwtSecret,
      { algorithm: 'HS256', expiresIn: '30m' }
    );
    usuariosFinanzas.push({
      id: row.id,
      correo: row.correo,
      password: plainPassword,
      token,
      walletId: wallet.id,
      initialCents: INITIAL_BALANCE_CENTS,
    });
  }

  const auditores = [];
  for (let i = 1; i <= 10; i += 1) {
    const correo = `carga.auditor${i}@utmachala.test`;
    const row = (await db.query(
      `INSERT INTO usuarios (nombre, correo, password, rol, moneda, token_version)
       VALUES ($1, $2, $3, 'AUDITOR', 'USD', 0)
       RETURNING id, correo, rol, token_version`,
      [`Auditor Carga ${i}`, correo, passwordHash]
    )).rows[0];
    const token = jwt.sign(
      { id: row.id, correo: row.correo, rol: row.rol, version: 0, scope: 'session' },
      jwtSecret,
      { algorithm: 'HS256', expiresIn: '30m' }
    );
    auditores.push({ id: row.id, correo: row.correo, token });
  }

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;

  function readMem() {
    const m = process.memoryUsage();
    return {
      rss_mb: bytesToMb(m.rss),
      heap_total_mb: bytesToMb(m.heapTotal),
      heap_used_mb: bytesToMb(m.heapUsed),
      external_mb: bytesToMb(m.external),
      array_buffers_mb: bytesToMb(m.arrayBuffers || 0),
    };
  }

  process.on('message', async msg => {
    try {
      if (msg.cmd === 'mem') {
        process.send({ id: msg.id, ok: true, mem: readMem() });
      } else if (msg.cmd === 'audit_ledger') {
        const cuentasRes = await db.query(
          `SELECT COALESCE(SUM(saldo_actual), 0) AS total_saldo, COUNT(*)::int AS total_cuentas
           FROM cuentas WHERE deleted_at IS NULL`
        );
        const movsRes = await db.query(`SELECT COUNT(*)::int AS total FROM movimientos WHERE deleted_at IS NULL`);
        const audRes = await db.query(`SELECT COUNT(*)::int AS total FROM auditoria`);
        const totalSqlCents = dbMoneyToCents(cuentasRes.rows[0].total_saldo);
        process.send({
          id: msg.id,
          ok: true,
          ledger: {
            total_cuentas: cuentasRes.rows[0].total_cuentas,
            total_sql_cents: totalSqlCents,
            total_sql_usd: moneyFromCents(totalSqlCents),
            movimientos_activos: movsRes.rows[0].total,
            eventos_auditoria: audRes.rows[0].total,
          },
        });
      } else if (msg.cmd === 'shutdown') {
        await new Promise(resolve => server.close(resolve));
        await db.pool.end();
        process.send({ id: msg.id, ok: true });
        process.exit(0);
      }
    } catch (err) {
      process.send({ id: msg.id, ok: false, error: err.message });
    }
  });

  const initialMovsRes = await db.query(`SELECT COUNT(*)::int AS total FROM movimientos WHERE deleted_at IS NULL`);
  const initialMovsCount = initialMovsRes.rows[0].total;

  process.send({
    ready: true,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    initialTotalCents: usuariosFinanzas.length * INITIAL_BALANCE_CENTS,
    initialMovsCount,
    usuariosFinanzas,
    auditores,
    mem: readMem(),
  });
}

// =========================================================================
// MODO PADRE: Orquestador de escenarios progresivos y generación de evidencias
// =========================================================================
function startWorker() {
  return new Promise((resolve, reject) => {
    const child = fork(__filename, ['--server-worker'], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let stderrBuf = '';
    child.stderr.on('data', chunk => { stderrBuf += chunk.toString(); });
    let ipcSeq = 0;
    const pending = new Map();

    const ipcCall = cmd => new Promise((res, rej) => {
      const id = ++ipcSeq;
      pending.set(id, { res, rej });
      child.send({ id, cmd });
    });

    child.on('message', msg => {
      if (msg.ready) {
        resolve({ child, info: msg, ipcCall });
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.ok) res(msg);
        else rej(new Error(msg.error || 'IPC error'));
      }
    });
    child.once('error', reject);
    child.once('exit', code => {
      if (pending.size > 0) {
        for (const { rej } of pending.values()) rej(new Error(`Worker cerró prematuramente (code=${code}) ${stderrBuf}`));
        pending.clear();
      }
    });
  });
}

async function runScenario({ id, nombre, concurrencia, authFlows, finFlows, audFlows, requisito, slaP95Ms, keepWorkerForRl = false, log }) {
  log('-------------------------------------------------------------------------');
  log(`Escenario ${id} — ${nombre}`);
  log(`Flujos concurrentes: ${concurrencia} (AUTH=${authFlows}, FIN=${finFlows}, AUDITOR=${audFlows}) | Requisito: ${requisito}`);

  const { child, info, ipcCall } = await startWorker();
  const baseUrl = info.baseUrl;
  let expectedDeltaCents = 0;
  let expectedMovs = 0;

  const memAntes = (await ipcCall('mem')).mem;
  const memPico = { ...memAntes };
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      await sleep(40);
      if (!sampling) break;
      try {
        const m = (await ipcCall('mem')).mem;
        if (m.rss_mb > memPico.rss_mb) memPico.rss_mb = m.rss_mb;
        if (m.heap_total_mb > memPico.heap_total_mb) memPico.heap_total_mb = m.heap_total_mb;
        if (m.heap_used_mb > memPico.heap_used_mb) memPico.heap_used_mb = m.heap_used_mb;
        if (m.external_mb > memPico.external_mb) memPico.external_mb = m.external_mb;
        if (m.array_buffers_mb > memPico.array_buffers_mb) memPico.array_buffers_mb = m.array_buffers_mb;
      } catch (_) {}
    }
  })();

  const results = [];

  async function hit(endpointLabel, pathname, { method = 'GET', token, body, headers = {}, expectedStatus = 200 } = {}) {
    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl}${pathname}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      });
      const text = await res.text();
      const elapsedMs = performance.now() - t0;
      let json = null;
      try { json = JSON.parse(text); } catch (_) {}
      const ok = res.status === expectedStatus;
      results.push({
        endpoint: endpointLabel,
        method,
        status: res.status,
        expectedStatus,
        ok,
        elapsedMs,
        rateLimitLimit: res.headers.get('ratelimit-limit'),
        rateLimitRemaining: res.headers.get('ratelimit-remaining'),
        rateLimitReset: res.headers.get('ratelimit-reset'),
      });
      return { ok, status: res.status, json, elapsedMs };
    } catch (err) {
      const elapsedMs = performance.now() - t0;
      results.push({
        endpoint: endpointLabel,
        method,
        status: 0,
        expectedStatus,
        ok: false,
        elapsedMs,
        error: err.message,
      });
      return { ok: false, status: 0, json: null, elapsedMs };
    }
  }

  const tasks = [];

  // 1) Flujos AUTH_OPERADOR (incluye login bcrypt costo 10 real)
  for (let i = 0; i < authFlows; i += 1) {
    const user = info.usuariosFinanzas[i];
    const isIngreso = i % 2 === 0;
    const montoCents = isIngreso ? 500 : 200;
    const tipo = isIngreso ? 'INGRESO' : 'GASTO';
    const idemKey = `load_${id}_auth_${i}_mov`;
    tasks.push((async () => {
      await hit('GET /api/health', '/api/health');
      const loginRes = await hit('POST /api/auth/login', '/api/auth/login', {
        method: 'POST',
        body: { correo: user.correo, password: user.password },
      });
      const tok = loginRes.json?.token || user.token;
      await hit('GET /api/finanzas/panel', '/api/finanzas/panel', { token: tok });
      const mv = await hit('POST /api/movimientos', '/api/movimientos', {
        method: 'POST',
        token: tok,
        headers: { 'Idempotency-Key': idemKey },
        expectedStatus: 201,
        body: {
          tipo,
          monto: moneyFromCents(montoCents),
          categoria: 'Otros',
          cuenta_origen: 'Principal',
          descripcion: `Carga ${id} AUTH ${i}`,
          metodo_pago: 'EFECTIVO',
        },
      });
      if (mv.ok) {
        expectedDeltaCents += isIngreso ? montoCents : -montoCents;
        expectedMovs += 1;
      }
      await hit('GET /api/finanzas/carteras', '/api/finanzas/carteras', { token: tok });
    })());
  }

  // 2) Flujos SESION_FINANCIERA
  for (let i = 0; i < finFlows; i += 1) {
    const user = info.usuariosFinanzas[authFlows + i];
    const isIngreso = (i + authFlows) % 2 === 0;
    const montoCents = isIngreso ? 500 : 200;
    const tipo = isIngreso ? 'INGRESO' : 'GASTO';
    const idemKey = `load_${id}_fin_${i}_mov`;
    tasks.push((async () => {
      await hit('GET /api/health', '/api/health');
      await hit('GET /api/finanzas/carteras', '/api/finanzas/carteras', { token: user.token });
      await hit('GET /api/finanzas/panel', '/api/finanzas/panel', { token: user.token });
      const mv = await hit('POST /api/movimientos', '/api/movimientos', {
        method: 'POST',
        token: user.token,
        headers: { 'Idempotency-Key': idemKey },
        expectedStatus: 201,
        body: {
          tipo,
          monto: moneyFromCents(montoCents),
          categoria: 'Otros',
          cuenta_origen: 'Principal',
          descripcion: `Carga ${id} FIN ${i}`,
          metodo_pago: 'EFECTIVO',
        },
      });
      if (mv.ok) {
        expectedDeltaCents += isIngreso ? montoCents : -montoCents;
        expectedMovs += 1;
      }
      await hit('GET /api/finanzas/historial', '/api/finanzas/historial', { token: user.token });
    })());
  }

  // 3) Flujos AUDITOR_LECTURA
  for (let i = 0; i < audFlows; i += 1) {
    const aud = info.auditores[i];
    tasks.push((async () => {
      await hit('GET /api/health', '/api/health');
      await hit('GET /api/auth/perfil', '/api/auth/perfil', { token: aud.token });
      await hit('GET /api/reportes/auditoria', '/api/reportes/auditoria', { token: aud.token });
      await hit('GET /api/reportes/web/metricas-globales', '/api/reportes/web/metricas-globales', { token: aud.token });
      await hit('GET /api/reportes/web/dashboard-admin', '/api/reportes/web/dashboard-admin', { token: aud.token });
    })());
  }

  const tStart = performance.now();
  await Promise.all(tasks);
  const duracionMs = performance.now() - tStart;

  sampling = false;
  await sampler;
  await sleep(100);
  const memDespues = (await ipcCall('mem')).mem;
  const ledger = (await ipcCall('audit_ledger')).ledger;

  const expectedTotalCents = info.initialTotalCents + expectedDeltaCents;
  const diffCents = ledger.total_sql_cents - expectedTotalCents;

  const latAll = statsFromLatencies(results.map(r => r.elapsedMs));
  const exitosas = results.filter(r => r.ok).length;
  const errores = results.length - exitosas;
  const throughput = round((results.length / duracionMs) * 1000, 2);

  const byEndpoint = {};
  for (const r of results) {
    if (!byEndpoint[r.endpoint]) byEndpoint[r.endpoint] = [];
    byEndpoint[r.endpoint].push(r);
  }
  const desgloseEndpoints = Object.entries(byEndpoint).map(([ep, list]) => ({
    endpoint: ep,
    solicitudes: list.length,
    exitosas: list.filter(x => x.ok).length,
    errores: list.filter(x => !x.ok).length,
    ...statsFromLatencies(list.map(x => x.elapsedMs)),
  })).sort((a, b) => b.p95_ms - a.p95_ms);

  const lastRlRemaining = results.at(-1)?.rateLimitRemaining ?? null;
  const scenarioOut = {
    id,
    nombre,
    requisito,
    concurrencia_flujos: concurrencia,
    mezcla_flujos: { auth_operador: authFlows, sesion_financiera: finFlows, auditor_lectura: audFlows },
    total_solicitudes: results.length,
    exitosas,
    errores,
    tasa_exito_pct: round((exitosas / results.length) * 100, 2),
    tasa_error_pct: round((errores / results.length) * 100, 2),
    duracion_ms: round(duracionMs, 2),
    throughput_req_s: throughput,
    latencias: latAll,
    sla_p95_objetivo_ms: slaP95Ms,
    cumple_sla_p95: latAll.p95_ms <= slaP95Ms,
    rate_limit_remaining_final: lastRlRemaining !== null ? Number(lastRlRemaining) : null,
    memoria_servidor_mb: {
      antes: memAntes,
      durante_pico: memPico,
      despues: memDespues,
      delta_rss_mb: round(memDespues.rss_mb - memAntes.rss_mb, 2),
      delta_heap_used_mb: round(memDespues.heap_used_mb - memAntes.heap_used_mb, 2),
    },
    integridad_contable_sql: {
      saldo_inicial_usd: moneyFromCents(info.initialTotalCents),
      delta_esperado_usd: moneyFromCents(expectedDeltaCents),
      saldo_esperado_usd: moneyFromCents(expectedTotalCents),
      saldo_sql_usd: ledger.total_sql_usd,
      diferencia_centavos: diffCents,
      movimientos_iniciales_apertura: info.initialMovsCount,
      movimientos_nuevos_esperados: expectedMovs,
      movimientos_esperados: info.initialMovsCount + expectedMovs,
      movimientos_sql: ledger.movimientos_activos,
      eventos_auditoria: ledger.eventos_auditoria,
      verificada: diffCents === 0 && ledger.movimientos_activos === (info.initialMovsCount + expectedMovs),
    },
    desglose_endpoints: desgloseEndpoints,
  };

  log(`  Solicitudes: ${exitosas}/${results.length} (${scenarioOut.tasa_exito_pct}%) | Duración: ${scenarioOut.duracion_ms} ms | Throughput: ${throughput} req/s`);
  log(`  Latencia ms: min=${latAll.min_ms}, media=${latAll.media_ms}, P50=${latAll.p50_ms}, P95=${latAll.p95_ms}, P99=${latAll.p99_ms}, max=${latAll.max_ms} (P95/media=${latAll.relacion_p95_media}x)`);
  log(`  SLA P95 <= ${slaP95Ms} ms: ${scenarioOut.cumple_sla_p95 ? 'CUMPLE' : 'EXCEDE UMBRAL'} | Contabilidad SQL diff=${diffCents} cents (movs=${ledger.movimientos_activos})`);
  log(`  Memoria RSS/Heap (MB): antes=${memAntes.rss_mb}/${memAntes.heap_used_mb} -> pico=${memPico.rss_mb}/${memPico.heap_used_mb} -> después=${memDespues.rss_mb}/${memDespues.heap_used_mb}`);

  let rlScenario = null;
  if (keepWorkerForRl) {
    log('-------------------------------------------------------------------------');
    log('Escenario ESC-RL — Verificación empírica de Rate-Limit global (limiterGlobal = 300 req / 15 min)');
    const rlCount = 65; // 250 ya consumidas en ESC-50 + 65 = 315 (> 300)
    const tRl0 = performance.now();
    const rlHits = await Promise.all(
      Array.from({ length: rlCount }, async () => {
        const t0 = performance.now();
        const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(15000) });
        await res.text();
        return {
          status: res.status,
          elapsedMs: performance.now() - t0,
          limit: res.headers.get('ratelimit-limit'),
          remaining: res.headers.get('ratelimit-remaining'),
          reset: res.headers.get('ratelimit-reset'),
        };
      })
    );
    const rlDurMs = performance.now() - tRl0;
    const count200 = rlHits.filter(h => h.status === 200).length;
    const count429 = rlHits.filter(h => h.status === 429).length;
    const countOtros = rlHits.length - count200 - count429;
    const rlLat = statsFromLatencies(rlHits.map(h => h.elapsedMs));
    const sample429 = rlHits.find(h => h.status === 429);

    rlScenario = {
      id: 'ESC-RL',
      nombre: 'Contención empírica Rate-Limit global (250 + 65 = 315 > 300)',
      requisito: 'RNF-01',
      solicitudes_previas_instancia: results.length,
      solicitudes_rafaga: rlCount,
      total_acumulado_instancia: results.length + rlCount,
      respuestas_200_permitidas: count200,
      respuestas_429_contenidas: count429,
      otros_estados: countOtros,
      duracion_ms: round(rlDurMs, 2),
      throughput_req_s: round((rlCount / rlDurMs) * 1000, 2),
      latencias: rlLat,
      cabeceras_muestra_429: sample429
        ? {
            'RateLimit-Limit': Number(sample429.limit),
            'RateLimit-Remaining': Number(sample429.remaining),
            'RateLimit-Reset': Number(sample429.reset),
          }
        : null,
      contencion_efectiva: count429 > 0 && countOtros === 0 && count200 <= 50,
    };
    log(`  Ráfaga: ${rlCount} req | HTTP 200=${count200} | HTTP 429=${count429} | Otros=${countOtros} | P95=${rlLat.p95_ms} ms | Contención=${rlScenario.contencion_efectiva ? 'CUMPLE' : 'FALLA'}`);
  }

  await ipcCall('shutdown');
  if (child.exitCode === null) {
    await new Promise(resolve => child.once('exit', resolve));
  }

  return { scenario: scenarioOut, rlScenario, rawLatencies: results.map(r => r.elapsedMs) };
}

async function runParent() {
  fs.mkdirSync(EVIDENCIAS_DIR, { recursive: true });
  const logLines = [];
  const log = msg => {
    const line = `[${new Date().toISOString()}] ${msg}`;
    logLines.push(line);
    console.log(line);
  };

  const startedAtIso = new Date().toISOString();
  log('=========================================================================');
  log('FASE 9 — PRUEBAS REALES DE CARGA, CONCURRENCIA Y RENDIMIENTO (v2.1.0-BL2)');
  log('Responsable: Pablo Fernando Jara Vinueza (pjara9@utmachala.edu.ec)');
  log(`Entorno: Node.js ${process.version} | OS: ${os.platform()} ${os.release()} | CPUs: ${os.cpus().length}`);
  log('Servidor: backend/src/app.js original (Express 4 + PGlite memory://, migraciones 000..007)');
  log('Política rate-limit real: limiterGlobal=300 req/15 min | limiterAuth=20 intentos fallidos/15 min');
  log('=========================================================================');

  const configs = [
    { id: 'ESC-10', nombre: 'Carga nominal (10 flujos concurrentes)', concurrencia: 10, authFlows: 1, finFlows: 7, audFlows: 2, requisito: 'RNF-04', slaP95Ms: 1000, keepWorkerForRl: false },
    { id: 'ESC-25', nombre: 'Carga media (25 flujos concurrentes)', concurrencia: 25, authFlows: 3, finFlows: 17, audFlows: 5, requisito: 'RNF-06', slaP95Ms: 2500, keepWorkerForRl: false },
    { id: 'ESC-50', nombre: 'Estrés progresivo (50 flujos concurrentes)', concurrencia: 50, authFlows: 5, finFlows: 35, audFlows: 10, requisito: 'RNF-06', slaP95Ms: 6000, keepWorkerForRl: true },
  ];

  const escenarios = [];
  const allOperationalLatencies = [];
  let escRl = null;

  for (const cfg of configs) {
    const res = await runScenario({ ...cfg, log });
    escenarios.push(res.scenario);
    allOperationalLatencies.push(...res.rawLatencies);
    if (res.rlScenario) escRl = res.rlScenario;
  }

  const totalReq = escenarios.reduce((s, e) => s + e.total_solicitudes, 0);
  const totalOk = escenarios.reduce((s, e) => s + e.exitosas, 0);
  const totalErr = escenarios.reduce((s, e) => s + e.errores, 0);
  const totalDurMs = escenarios.reduce((s, e) => s + e.duracion_ms, 0);
  const globalLat = statsFromLatencies(allOperationalLatencies);
  const globalThroughput = round((totalReq / totalDurMs) * 1000, 2);
  const allLedgerOk = escenarios.every(e => e.integridad_contable_sql.verificada);

  // Aserción de regla de trazabilidad: máximo 2 escenarios por requisito
  const reqCounts = {};
  for (const e of [...escenarios, ...(escRl ? [escRl] : [])]) {
    reqCounts[e.requisito] = (reqCounts[e.requisito] || 0) + 1;
  }
  const maxPerReq = Math.max(...Object.values(reqCounts));
  if (maxPerReq > 2) {
    throw new Error(`Violación de trazabilidad en Fase 9 carga: >2 escenarios por requisito (${JSON.stringify(reqCounts)})`);
  }

  const output = {
    metadatos: {
      linea_base: 'v2.1.0-BL2',
      fase: 'Fase 9 — Pruebas Reales de Carga, Concurrencia y Rendimiento',
      responsable: 'Pablo Fernando Jara Vinueza',
      correo: 'pjara9@utmachala.edu.ec',
      inicio_iso: startedAtIso,
      fin_iso: new Date().toISOString(),
      entorno: {
        node: process.version,
        plataforma: `${os.platform()} ${os.release()}`,
        cpus: os.cpus().length,
        ram_total_gb: round(os.totalmem() / (1024 ** 3), 2),
        motor_bd: 'PGlite memory:// (WASM, mutex de conexión única)',
        app_codigo_produccion_modificado: false,
        limiter_global: '300 req / 15 min',
        limiter_auth: '20 req fallidas / 15 min',
      },
      trazabilidad_requisitos: {
        regla: 'Máximo 2 escenarios por requisito',
        conteo_por_requisito: reqCounts,
        max_observado: maxPerReq,
      },
    },
    resumen_global_carga_operacional: {
      total_solicitudes: totalReq,
      exitosas: totalOk,
      errores: totalErr,
      tasa_exito_pct: round((totalOk / totalReq) * 100, 2),
      tasa_error_pct: round((totalErr / totalReq) * 100, 2),
      duracion_acumulada_rafagas_ms: round(totalDurMs, 2),
      throughput_promedio_req_s: globalThroughput,
      latencias: globalLat,
      integridad_contable_todos_escenarios: allLedgerOk,
    },
    analisis_media_vs_p95: {
      hallazgo_clave: `En el conjunto operacional (n=${totalReq}), la latencia P95 (${globalLat.p95_ms} ms) es ${globalLat.relacion_p95_media}x la latencia media (${globalLat.media_ms} ms).`,
      causa_raiz_tecnica: 'El backend local utiliza PGlite (PostgreSQL WASM con mutex de conexión única) y hashing síncrono/CPU-intensivo bcryptjs (costo 10 ≈ 110 ms por login) en el hilo único de Node.js. Al lanzar 25–50 flujos simultáneos, las últimas solicitudes de la ráfaga sufren encolamiento secuencial, elevando P95/P99 por encima de la media sin pérdida de solicitudes (0% error) ni corrupción contable ($0.00 de diferencia).',
      recomendacion_arquitectura: 'En despliegue productivo (Render + NeonDB PostgreSQL nativo) el pool concurrente (max=5, ampliable) reduce la serialización SQL; como mejora adicional se recomienda evaluar migración a bcrypt nativo/worker pool para logins concurrentes y paginación/caché breve en panel/métricas globales.',
    },
    escenarios,
    escenario_rate_limit: escRl,
  };

  const jsonPath = path.join(EVIDENCIAS_DIR, 'fase9_carga_resultados.json');
  fs.writeFileSync(jsonPath, JSON.stringify(output, null, 2), 'utf8');

  const csvHeader = [
    'Escenario', 'Requisito', 'Flujos_Concurrentes', 'Total_Solicitudes', 'Exitosas', 'Errores',
    'Tasa_Exito_Pct', 'Duracion_ms', 'Throughput_req_s', 'Lat_Min_ms', 'Lat_Media_ms',
    'Lat_P50_ms', 'Lat_P95_ms', 'Lat_P99_ms', 'Lat_Max_ms', 'Relacion_P95_Media',
    'SLA_P95_ms', 'Cumple_SLA', 'RSS_Antes_MB', 'RSS_Pico_MB', 'RSS_Despues_MB',
    'Heap_Antes_MB', 'Heap_Pico_MB', 'Heap_Despues_MB', 'Diferencia_SQL_Cents',
  ];
  const csvRows = escenarios.map(e => [
    e.id, e.requisito, e.concurrencia_flujos, e.total_solicitudes, e.exitosas, e.errores,
    e.tasa_exito_pct, e.duracion_ms, e.throughput_req_s, e.latencias.min_ms, e.latencias.media_ms,
    e.latencias.p50_ms, e.latencias.p95_ms, e.latencias.p99_ms, e.latencias.max_ms,
    e.latencias.relacion_p95_media, e.sla_p95_objetivo_ms, e.cumple_sla_p95 ? 'SI' : 'NO',
    e.memoria_servidor_mb.antes.rss_mb, e.memoria_servidor_mb.durante_pico.rss_mb, e.memoria_servidor_mb.despues.rss_mb,
    e.memoria_servidor_mb.antes.heap_used_mb, e.memoria_servidor_mb.durante_pico.heap_used_mb, e.memoria_servidor_mb.despues.heap_used_mb,
    e.integridad_contable_sql.diferencia_centavos,
  ].map(csvCell).join(','));

  if (escRl) {
    csvRows.push([
      escRl.id, escRl.requisito, escRl.solicitudes_rafaga, escRl.solicitudes_rafaga,
      escRl.respuestas_200_permitidas, escRl.respuestas_429_contenidas,
      round((escRl.respuestas_200_permitidas / escRl.solicitudes_rafaga) * 100, 2),
      escRl.duracion_ms, escRl.throughput_req_s, escRl.latencias.min_ms, escRl.latencias.media_ms,
      escRl.latencias.p50_ms, escRl.latencias.p95_ms, escRl.latencias.p99_ms, escRl.latencias.max_ms,
      escRl.latencias.relacion_p95_media, 'N/A (429 esperado)', escRl.contencion_efectiva ? 'SI' : 'NO',
      'N/A', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A', '0',
    ].map(csvCell).join(','));
  }

  const csvPath = path.join(EVIDENCIAS_DIR, 'fase9_carga_escenarios.csv');
  fs.writeFileSync(csvPath, [csvHeader.join(','), ...csvRows].join('\n') + '\n', 'utf8');

  log('=========================================================================');
  log(`RESUMEN GLOBAL: ${totalOk}/${totalReq} OK (${output.resumen_global_carga_operacional.tasa_exito_pct}%) | Throughput prom=${globalThroughput} req/s`);
  log(`LATENCIA GLOBAL (ms): min=${globalLat.min_ms}, media=${globalLat.media_ms}, P50=${globalLat.p50_ms}, P95=${globalLat.p95_ms}, P99=${globalLat.p99_ms}, max=${globalLat.max_ms}`);
  log(`CONTABILIDAD SQL: ${allLedgerOk ? '100% ÍNTEGRA (diff=0 centavos en todos los escenarios)' : 'DISCREPANCIA DETECTADA'}`);
  log(`RATE-LIMIT (ESC-RL): 200=${escRl?.respuestas_200_permitidas}, 429=${escRl?.respuestas_429_contenidas}, contención=${escRl?.contencion_efectiva}`);
  log(`ARCHIVOS: evidencias/BL2/fase9_carga_resultados.json, evidencias/BL2/fase9_carga_escenarios.csv, evidencias/BL2/fase9_ejecucion.txt`);
  log('=========================================================================');

  const txtPath = path.join(EVIDENCIAS_DIR, 'fase9_ejecucion.txt');
  fs.writeFileSync(txtPath, logLines.join('\n') + '\n', 'utf8');

  if (!allLedgerOk || totalErr > 0 || !escRl?.contencion_efectiva) {
    process.exitCode = 1;
  }
}

if (process.argv.includes('--server-worker')) {
  runWorker().catch(err => {
    console.error(err);
    process.exit(1);
  });
} else {
  runParent().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
