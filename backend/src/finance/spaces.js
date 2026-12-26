const db=require('../config/db');
const v=require('./validation');
const rows=async(c,s,p)=>(await c.query(s,p)).rows;
const one=async(...args)=>(await rows(...args))[0];
async function log(c,uid,action,id){
 const e=await one(c,"INSERT INTO auditoria(usuario_id,accion,entidad,entidad_id) VALUES($1,$2,'espacio',$3) RETURNING id",[uid,action,id]);
 return 'espacio-'+e.id;
}
async function notify(c,uid,key,msg){
 await c.query('INSERT INTO avisos(usuario_id,clave,mensaje) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[uid,key,msg]);
}
async function access(c,uid,id,owner=false){
 // Acquire the lock before reading membership so a waiting write sees revocations.
 const g=await one(c,'SELECT * FROM fin_grupos WHERE id=$1 FOR UPDATE',[id]);
 const m=await one(c,'SELECT * FROM fin_miembros WHERE grupo_id=$1 AND usuario_id=$2 AND activo',[id,uid]);
 if(!g||!m||owner&&g.propietario_id!==uid)v.fail('Acceso no autorizado.',403);
 return {...g,...m};
}
const pending=uid=>rows(db,"SELECT i.*,g.nombre FROM invitaciones i JOIN fin_grupos g ON g.id=i.grupo_id WHERE i.usuario_id=$1 AND estado='PENDIENTE'",[uid]);
const detail=(uid,id)=>db.withTransaction(async c=>{
 const group=await access(c,uid,id);
 const recursos=await rows(c,'SELECT * FROM recursos_grupo WHERE grupo_id=$1 ORDER BY id',[id]);
 const movimientos=await rows(c,'SELECT o.*,u.nombre AS autor,r.nombre AS cartera FROM operaciones_grupo o JOIN usuarios u ON u.id=o.usuario_id JOIN recursos_grupo r ON r.id=o.cartera_id WHERE o.grupo_id=$1 ORDER BY o.id DESC',[id]);
 const invitaciones=group.propietario_id!==uid?[]:await rows(c,"SELECT i.*,u.nombre FROM invitaciones i JOIN usuarios u ON u.id=i.usuario_id WHERE i.grupo_id=$1 AND estado='PENDIENTE'",[id]);
 return {recursos,movimientos,invitaciones};
});
const invite=(uid,id,b)=>db.withTransaction(async c=>{
 const g=await access(c,uid,id,true);
 const email=v.text(b.correo,'Correo',254,true);
 const user=await one(c,'SELECT id FROM usuarios WHERE lower(correo)=lower($1) AND deleted_at IS NULL',[email]);
 if(!user)v.fail('No se encontró una cuenta activa.',404);
 if(await one(c,'SELECT 1 FROM fin_miembros WHERE grupo_id=$1 AND usuario_id=$2 AND activo',[id,user.id]))v.fail('Ya participa en el espacio.',409);
 const i=await one(c,'INSERT INTO invitaciones(grupo_id,usuario_id,escritura) VALUES($1,$2,$3) RETURNING *',[id,user.id,b.escritura===true]);
 await notify(c,user.id,await log(c,uid,'INVITACION',id),'Te invitaron a '+g.nombre);
 return i;
});
const respond=(uid,id,b)=>db.withTransaction(async c=>{
 const state=v.choice(b.estado,['ACEPTADA','RECHAZADA','CANCELADA'],'Estado');
 const i=await one(c,"SELECT * FROM invitaciones WHERE id=$1 AND estado='PENDIENTE' FOR UPDATE",[id]);
 if(!i)v.fail('Invitación no disponible.',404);
 const g=await one(c,'SELECT * FROM fin_grupos WHERE id=$1 FOR UPDATE',[i.grupo_id]);
 const cancel=state==='CANCELADA';
 if(uid!==(cancel?g.propietario_id:i.usuario_id))v.fail('No autorizado.',403);
 if(state==='ACEPTADA')await c.query("INSERT INTO fin_miembros(grupo_id,usuario_id,escritura) VALUES($1,$2,$3) ON CONFLICT(grupo_id,usuario_id) DO UPDATE SET activo=true,escritura=excluded.escritura",[g.id,uid,i.escritura]);
 await c.query('UPDATE invitaciones SET estado=$2 WHERE id=$1',[id,state]);
 await notify(c,cancel?i.usuario_id:g.propietario_id,await log(c,uid,'INVITACION_'+state,g.id),g.nombre+' · Invitación '+state.toLowerCase());
 return {estado:state};
});
const change=(uid,id,b)=>db.withTransaction(async c=>{
 const action=v.choice(b.accion,['EDITAR','SALIR','REVOCAR','LECTURA','ESCRITURA'],'Acción');
 const g=await access(c,uid,id,action!=='SALIR');
 const key=await log(c,uid,action,id);
 if(action==='EDITAR'){
 const nombre=v.text(b.nombre);
 await c.query('UPDATE fin_grupos SET nombre=$2 WHERE id=$1',[id,nombre]);
 return {nombre};
 }
 const target=action==='SALIR'?uid:v.id(b.usuario_id);
 if(target===g.propietario_id)v.fail('El propietario debe conservar el acceso.',409);
 const active=!['SALIR','REVOCAR'].includes(action);
 const res=await one(c,'UPDATE fin_miembros SET activo=$3, escritura=$4 WHERE grupo_id=$1 AND usuario_id=$2 AND activo RETURNING *',[id,target,active,action==='ESCRITURA']);
 if(!res)v.fail('Colaborador inactivo.',404);
 await notify(c,action==='SALIR'?g.propietario_id:target,key,g.nombre+' · Permisos actualizados · '+action);
 return res;
});
const resource=(uid,id,b)=>db.withTransaction(async c=>{
 await access(c,uid,id,true);
 const type=v.choice(b.tipo,['CARTERA','META','PRESUPUESTO'],'Tipo');
 await log(c,uid,'CREAR_'+type,id);
 return one(c,'INSERT INTO recursos_grupo(grupo_id,tipo,nombre,objetivo) VALUES($1,$2,$3,$4) RETURNING *',[id,type,v.text(b.nombre),type==='CARTERA'?null:v.money(v.cents(b.objetivo))]);
});
const post=(uid,id,b)=>db.withTransaction(async c=>{
 const g=await access(c,uid,id);
 if(!g.escritura)v.fail('Solo lectura.',403);
 const tipo=v.choice(b.tipo,['INGRESO','GASTO','APORTE'],'Tipo'),monto=v.money(v.cents(b.monto)),wallet=v.id(b.cartera_id),key=v.key(b.idempotencia);
 const target=b.recurso_id?v.id(b.recurso_id):null,desc=v.text(b.descripcion||tipo,'Descripción',250,true);
 const prior=await one(c,'SELECT * FROM operaciones_grupo WHERE grupo_id=$1 AND usuario_id=$2 AND clave=$3',[id,uid,key]);
 if(prior){
 if(prior.tipo!==tipo||prior.cartera_id!==wallet||prior.recurso_id!==target||prior.descripcion!==desc||Number(prior.monto)!==Number(monto))v.fail('Referencia utilizada.',409);
 return prior;
 }
 if(tipo==='APORTE'&&!target||tipo==='INGRESO'&&target)v.fail('Destino incorrecto.');
 const updated=await one(c,"UPDATE recursos_grupo SET saldo=saldo+$3::numeric WHERE grupo_id=$1 AND id=$2 AND tipo='CARTERA' AND saldo+$3::numeric>=0 RETURNING id",[id,wallet,tipo==='INGRESO'?monto:'-'+monto]);
 if(!updated)v.fail('Cartera no disponible o saldo insuficiente.',409);
 if(target){
 const r=await one(c,"UPDATE recursos_grupo SET saldo=saldo+$3::numeric WHERE grupo_id=$1 AND id=$2 AND tipo=$4 AND (tipo='PRESUPUESTO' OR saldo+$3::numeric<=objetivo) RETURNING *",[id,target,monto,tipo==='GASTO'?'PRESUPUESTO':'META']);
 if(!r)v.fail('Destino no válido o meta superada.',409);
 }
 const op=await one(c,'INSERT INTO operaciones_grupo(grupo_id,usuario_id,cartera_id,recurso_id,tipo,monto,descripcion,clave) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[id,uid,wallet,target,tipo,monto,desc,key]);
 await c.query('INSERT INTO avisos(usuario_id,clave,mensaje) SELECT usuario_id,$2,$3 FROM fin_miembros WHERE grupo_id=$1 AND activo AND usuario_id<>$4',[id,await log(c,uid,'COMPARTIDO_'+tipo,id),g.nombre+' · Nueva operación compartida',uid]);
 return op;
});
module.exports={notify,pending,detail,invite,respond,change,resource,post};
