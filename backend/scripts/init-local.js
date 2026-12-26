const fs=require('node:fs');
const path=require('node:path');
const db=require('../src/config/db');
async function initialize() {
 const dir=path.resolve(__dirname,'../../database/migrations');
 await db.withTransaction(async client=>{
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  await client.query('LOCK TABLE schema_migrations IN EXCLUSIVE MODE');
  for(const name of fs.readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort()){
   if((await client.query('SELECT name FROM schema_migrations WHERE name=$1',[name])).rows.length)continue;
   await client.query(fs.readFileSync(path.join(dir,name),'utf8'));
   await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
  }
 });
}
if(require.main===module) initialize().then(()=>console.log('Base de datos local inicializada.')).catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>db.pool.end());
module.exports={initialize};
