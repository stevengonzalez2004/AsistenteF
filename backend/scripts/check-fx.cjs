// RF-14. Solo envía base USD y monedas EUR, MXN. Nunca consulta cuentas.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
Object.assign(process.env, {
  APP_MODE:'test', DB_ENGINE:'pglite', DATABASE_URL:'', PGLITE_DATA_DIR:'memory://',
  JWT_SECRET:randomBytes(48).toString('hex'), REFRESH_JWT_SECRET:randomBytes(48).toString('hex'),
  FX_PROVIDER_URL:'https://api.frankfurter.dev/v1', FX_PROVIDER:'off',
  GOOGLE_ENABLED:'false', SMTP_ENABLED:'false', AI_PROVIDER:'disabled'
});
const db = require('../src/config/db');
const fx = require('../src/finance/fx');
async function run() {
  await require('./init-local').initialize();
  const result = await fx.refresh();
  assert.equal(result.insertadas, 2);
  const snap = await fx.snapshot();
  assert.equal(snap.fecha_cotizacion, result.fecha_cotizacion);
  const {estado,antiguedad_dias} = fx.status(snap,require('../src/finance/validation').today());
  assert.ok(antiguedad_dias >= 0);
  for (const currency of ['EUR','MXN']) assert.ok(fx.quote(snap,'USD',currency));
  console.log({date:new Date(), ...result, estado, antiguedad_dias});
}
run().finally(()=>db.pool.end());
