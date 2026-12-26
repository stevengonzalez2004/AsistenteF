// Prueba cerrada, sin servidor de producción ni datos persistentes.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
Object.assign(process.env, {
  APP_MODE:'test', DB_ENGINE:'pglite', DATABASE_URL:'', PGLITE_DATA_DIR:'memory://',
  JWT_SECRET:randomBytes(48).toString('hex'), REFRESH_JWT_SECRET:randomBytes(48).toString('hex'),
  GOOGLE_ENABLED:'false', SMTP_ENABLED:'false', AI_PROVIDER:'disabled', FX_PROVIDER:'off'
});
const db = require('../src/config/db');
const service = require('../src/finance/service');
const {transfer} = require('../src/finance/multicurrency');
const times = [], cycles = [];
const now = () => performance.now();
const mean = key => cycles.reduce((sum,c) => sum+c[key],0)/cycles.length;
const target = {p95Ms:500, recoveryMs:2000, availabilityPct:99};
async function run(){
  await require('./init-local').initialize();
  const id = (await db.query("INSERT INTO usuarios(nombre,correo,rol) VALUES('Ensayo','load@example.test','USUARIO') RETURNING id")).rows[0].id;
  const a = await service.createWallet(id,{nombre:'Origen',saldo_inicial:500});
  const b = await service.createWallet(id,{nombre:'Destino'});
  const input = n => ({origen_id:a.id,destino_id:b.id,monto:1,idempotencia:'ensayo_carga_'+n});
  const balances = async () => (await service.listWallets(id)).map(w=>Number(w.saldo_actual));
  let start = now();
  for(let cycle=0;cycle<5;cycle++){
    for(let batch=0;batch<10;batch++){
      await Promise.all(Array.from({length:4},async (_,index)=>{
        const t=now();
        const result=await transfer(id,input(cycle*40+batch*4+index),service.movement);
        times.push(now()-t);
        assert.ok(!result.repetido);
      }));
    }
    const before=await balances();
    const op=input('retry_'+cycle);
    const fault=now();
    await assert.rejects(transfer(id,op,async(...args)=>{
      await service.movement(...args);
      throw new Error('interrupción controlada');
    }),/interrupción controlada/);
    assert.deepEqual(await balances(),before);
    await transfer(id,op,service.movement);
    assert.deepEqual(await balances(),[before[0]-1,before[1]+1]);
    const end=now();
    cycles.push({upMs:fault-start,recoveryMs:end-fault});
    start=end;
  }
  assert.deepEqual(await balances(),[295,205]);
  times.sort((a,b)=>a-b);
  const p95Ms=times[Math.ceil(times.length*.95)-1];
  const mttf=mean('upMs'), mttr=mean('recoveryMs'), mtbf=mttf+mttr;
  const availabilityPct=100*mttf/mtbf;
  console.log(JSON.stringify({date:new Date(),node:process.version,platform:process.platform,target,
    count:times.length,concurrency:4,p95Ms,cycles,mttf,mttr,mtbf,availabilityPct,
    availabilityMet:availabilityPct>=target.availabilityPct,balances:await balances()},null,2));
  assert.ok(p95Ms<=target.p95Ms && cycles.every(c=>c.recoveryMs<=target.recoveryMs));
}
run().finally(()=>db.pool.end());
