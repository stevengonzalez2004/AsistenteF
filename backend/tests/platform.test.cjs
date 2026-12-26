const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const pg=process.env.TEST_CLUSTER_URL;
if(pg&&!/^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/af_test$/.test(pg))throw Error('Solo se admite el clúster de prueba local.');
Object.assign(process.env,{DB_ENGINE:pg?'postgres':'pglite',DATABASE_URL:pg||'',PGLITE_DATA_DIR:'memory://',JWT_SECRET:randomBytes(48).toString('hex'),REFRESH_JWT_SECRET:randomBytes(48).toString('hex'),AI_PROVIDER:'disabled',FX_PROVIDER:'off',APP_MODE:'test'});
const db=require('../src/config/db'),f=require('../src/finance/service'),mc=require('../src/finance/multicurrency');
let server,url,users;
before(async()=>{
 if(pg&& (await db.query("SELECT to_regclass('public.usuarios') AS u")).rows[0].u)throw Error('La base de prueba debe estar vacía.');
 await require('../scripts/init-local').initialize();
 users=(await db.query("INSERT INTO usuarios(nombre,correo,rol) VALUES('Ana','ana@example.test','USUARIO'),('Ben','ben@example.test','USUARIO'),('Ada','ada@example.test','ADMINISTRADOR') RETURNING id")).rows.map(x=>x.id);
 server=require('../src/app').listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));url='http://127.0.0.1:'+server.address().port+'/api/';
});
after(async()=>{server?.close();await db.pool.end();});
async function call(n,path,body,method=body?'POST':'GET',key){
 const token=require('jsonwebtoken').sign({id:users[n],version:0},process.env.JWT_SECRET,{expiresIn:'5m'});
 const r=await fetch(url+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify(body)});
 const json=await r.json();return {status:r.status,data:json.data??json};
}
test('RF-02 RF-03 RF-10 · administración sin accesos privados',async()=>{
 for(const [path,m] of [['movimientos/admin/todos','GET'],['movimientos/admin/1/duplicar','POST'],['usuarios/1/movimientos/2','PUT'],['usuarios/1/movimientos/2','DELETE'],['usuarios/1/password','PUT'],['configuracion/respaldo/restaurar','POST'],['reportes/admin/generar?tipo=top-usuarios','GET'],['usuarios/1','PUT']])assert.equal((await call(2,path,m==='GET'?undefined:{correo:'otra@example.test'},m)).status,403,path);
 const list=await call(2,'usuarios');assert.equal(list.status,200);assert.ok(!JSON.stringify(list).includes('balance_total'));
});
test('RF-02 RF-04 RF-13 · invitaciones, aislamiento, permisos y revocación',async()=>{
 const group=(await call(0,'finanzas/grupos',{nombre:'Hogar'})).data;
 const path='finanzas/grupos/'+group.id;
 const invite=()=>call(0,path+'/miembros',{correo:'ben@example.test'});
 const answer=(i,estado,n=1)=>call(n,'finanzas/invitaciones/'+i.data.id,{estado},'PATCH');
 let inv=await invite();assert.equal((await invite()).status,409);
 assert.equal((await answer(inv,'ACEPTADA',2)).status,403);
 assert.equal((await answer(inv,'RECHAZADA')).status,200);
 inv=await invite();assert.equal((await answer(inv,'CANCELADA',0)).status,200);
 inv=await invite();assert.equal((await answer(inv,'ACEPTADA')).status,200);
 assert.equal((await call(1,path)).data.grupo.rol,'COLABORADOR');
 const create=async tipo=>(await call(0,path+'/recursos',{tipo,nombre:tipo,objetivo:50})).data.id;
 const w=await create('CARTERA'),m=await create('META'),b=await create('PRESUPUESTO');
 const post=(tipo,recurso_id)=>call(1,path+'/operaciones',{tipo,recurso_id,cartera_id:w,monto:tipo==='INGRESO'?40:10,idempotencia:'prueba_'+tipo});
 assert.equal((await post('INGRESO')).status,403);
 const change=accion=>call(0,path,{accion,usuario_id:users[1]},'PATCH');
 await change('ESCRITURA');
 for(const r of [await post('INGRESO'),await post('INGRESO'),await post('APORTE',m),await post('GASTO',b)])assert.equal(r.status,200,JSON.stringify(r));
 assert.equal((await f.listWallets(users[1])).length,0);
 await change('REVOCAR');
 assert.equal((await call(1,path)).status,404);
 assert.equal((await post('INGRESO')).status,403);
 const d=(await call(0,path)).data;assert.equal(d.movimientos.length,3);assert.equal(+d.recursos[0].saldo,20);
 assert.ok((await call(1,'finanzas/avisos')).data.items.length);
 await call(1,'finanzas/avisos',{todos:true},'PATCH');
 assert.ok((await call(1,'finanzas/avisos')).data.items.every(a=>a.leido));
});
test('RF-06 RNF-12 · fallo entre escritura y commit, recuperación concurrente',async()=>{
 const id=users[0],a=await f.createWallet(id,{nombre:'Origen',saldo_inicial:100}),b=await f.createWallet(id,{nombre:'Destino'});
 const input={origen_id:a.id,destino_id:b.id,monto:20,idempotencia:'ensayo_fallo'};
 const snapshot=async()=>[(await f.listWallets(id)).map(w=>+w.saldo_actual),(await db.query('SELECT count(*) n FROM movimientos')).rows[0].n];
 const prior=await snapshot();
 await assert.rejects(mc.transfer(id,input,async(...args)=>{await f.movement(...args);throw Error('fallo de prueba');}),/fallo de prueba/);
 assert.deepEqual(await snapshot(),prior);
 const result=await Promise.all(Array.from({length:6},()=>mc.transfer(id,input,f.movement)));
 assert.equal(result.filter(x=>!x.repetido).length,1);
 assert.deepEqual((await snapshot())[0],[80,20]);
 assert.equal(Number((await snapshot())[1]),Number(prior[1])+1);
});
test('RF-06 RF-12 RF-14 · recibos, historial y asistente privado',async()=>{
 const body={tipo:'INGRESO',cuenta_origen:'Origen',monto:25,categoria:'Otros'};
 for(let i=0;i<2;i++)assert.ok([200,201].includes((await call(0,'movimientos',body,'POST','movil_001')).status));
 assert.equal((await call(0,'finanzas/operaciones/movil_001')).data.confirmada,true);
 assert.equal((await call(1,'finanzas/operaciones/movil_001')).data.confirmada,false);
 assert.equal((await call(0,'finanzas/historial')).data.filter(r=>Number(r.monto)===25).length,1);
 const answer=await call(0,'ia/preguntar',{pregunta:'Mis ingresos'});
 assert.match(answer.data.respuesta,/125.00/);
 assert.equal((await call(1,'ia/historial')).data.length,0);
});

test('RF-07 OpenAPI cubre las rutas montadas y Swagger responde',async()=>{
 const doc=await (await fetch(url+'openapi.json')).json();
 assert.equal(doc.openapi,'3.0.3');
 for(const [prefix,router] of Object.entries(require('../src/routes').modules)){
  for(const {route} of router.stack.filter(l=>l.route)){
   const path=('/'+prefix+route.path).replace(/\/$/,'').replace(/:(\w+)/g,'{$1}');
   for(const method of Object.keys(route.methods))assert.ok(doc.paths[path]?.[method],method+' '+path);
  }
 }
 assert.match(await (await fetch(url+'docs/')).text(),/swagger-ui/);
});
