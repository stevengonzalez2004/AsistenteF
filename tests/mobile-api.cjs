// RF-01, RF-04, RF-06. No usa credenciales ni datos persistentes.
const { randomBytes } = require('node:crypto');
Object.assign(process.env, {
  APP_MODE:'test', DB_ENGINE:'pglite', PGLITE_DATA_DIR:'memory://',
  JWT_SECRET:randomBytes(48).toString('hex'), REFRESH_JWT_SECRET:randomBytes(48).toString('hex'),
  GOOGLE_ENABLED:'false', SMTP_ENABLED:'false', AI_PROVIDER:'disabled', FX_PROVIDER:'off'
});
const db=require('../backend/src/config/db');
async function check(){
 await require('../backend/scripts/init-local').initialize();
 const server=require('../backend/src/app').listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const port=server.address().port;
 try{
  const {spawn}=require('node:child_process');
  const args=['run','-DAPI_URL=http://127.0.0.1:'+port+'/api','tool/check_api.dart'];
  const windows=process.platform==='win32';
  const child=spawn(windows?'cmd.exe':'dart',windows?['/d','/c','dart',...args]:args,{cwd:require('node:path').resolve(__dirname,'../mobile'),stdio:'inherit'});
  process.exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>resolve(code??1));});
 }finally{server.close();}
}
check().finally(()=>db.pool.end());
