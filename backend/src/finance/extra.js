const db=require('../config/db');
const f=require('./service'),v=require('./validation'),spaces=require('./spaces');
const query=async(sql,args)=>(await db.query(sql,args)).rows;
exports.fullGroup=async(u,id)=>({...await f.groupDetail(u,id),...await spaces.detail(u,id)});
exports.status=async(u,key)=>({confirmada:!!(await query('SELECT 1 FROM solicitudes WHERE usuario_id=$1 AND clave=$2',[u,v.key(key)])).length});
exports.wallet=(u,id,b)=>db.withTransaction(async c=>{
 const w=(await c.query('SELECT * FROM cuentas WHERE usuario_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',[u,id])).rows[0];
 if(!w)v.fail('Cartera no encontrada.',404);
 if((await c.query('SELECT 1 FROM fin_metas WHERE cuenta_id=$1',[id])).rows.length)v.fail('Administra esta cartera desde Metas.',409);
 if(b.cerrar===true){
 if(Number(w.saldo_actual)||(await c.query('SELECT 1 FROM fin_recurrentes WHERE cuenta_id=$1 AND activo',[id])).rows.length)v.fail('Debe quedar sin saldo ni recordatorios activos.',409);
 await c.query('UPDATE cuentas SET deleted_at=now() WHERE id=$1',[id]);
 }else await c.query('UPDATE cuentas SET nombre=$2 WHERE id=$1',[id,v.text(b.nombre)]);
 await c.query("INSERT INTO auditoria(usuario_id,accion,entidad_id) VALUES($1,$2,$3)",[u,b.cerrar===true?'CERRAR_CARTERA':'EDITAR_CARTERA',id]);
 return {id};
});
exports.goal=(u,id,b)=>db.withTransaction(async c=>{
 const name=v.text(b.nombre),amount=v.money(v.cents(b.objetivo));
 const r=await c.query('UPDATE fin_metas m SET nombre=$3,objetivo=$4,fecha_objetivo=$5 FROM cuentas c WHERE m.id=$1 AND m.usuario_id=$2 AND c.id=m.cuenta_id AND c.saldo_actual<=$4 RETURNING m.*',[id,u,name,amount,v.date(b.fecha_objetivo,true)]);
 if(!r.rows.length)v.fail('Revisa la meta y el saldo ahorrado.',409);
 await c.query('UPDATE cuentas SET nombre=$2 WHERE id=$1',[r.rows[0].cuenta_id,'Meta: '+name.slice(0,94)]);
 return r.rows[0];
});
exports.alerts=async u=>{
 const {alertas}= (await query('SELECT alertas FROM usuarios WHERE id=$1',[u]))[0];
 if(alertas){
 const now=v.today(),soon=new Date(Date.parse(now)+3*86400000).toISOString().slice(0,10);
 const add=(k,m)=>spaces.notify(db,u,k,m);
 for(const b of await f.listBudgets(u,now.slice(0,7)))if(b.porcentaje>=80)await add('p'+b.id+'-'+(b.porcentaje>=100?100:80),b.categoria+(b.porcentaje>=100?' · Límite alcanzado':' · Presupuesto al 80% o más'));
 for(const g of await f.listGoals(u))if(g.porcentaje>=100)await add('m'+g.id+'-'+g.objetivo,'Meta alcanzada · '+g.nombre);
 for(const r of await f.listRecurring(u))if(r.activo&&r.proxima_fecha<=soon)await add('r'+r.id+r.proxima_fecha,'Confirma '+r.nombre+' · '+r.proxima_fecha);
 for(const d of await f.listDebts(u))if(d.estado==='PENDIENTE'&&d.fecha_vencimiento&&d.fecha_vencimiento<=soon)await add('d'+d.id+d.fecha_vencimiento,d.nombre+' · Vencimiento '+d.fecha_vencimiento);
 }
 return {alertas,items:await query('SELECT id,mensaje,fecha,leido FROM avisos WHERE usuario_id=$1 ORDER BY id DESC',[u])};
};
exports.read=async(u,b)=>{
 if(typeof b.alertas==='boolean')await query('UPDATE usuarios SET alertas=$2 WHERE id=$1',[u,b.alertas]);
 else await query('UPDATE avisos SET leido=true WHERE usuario_id=$1 AND ($2::int IS NULL OR id=$2)',[u,b.todos===true?null:v.id(b.id)]);
 return {ok:true};
};
exports.history=async(u,q)=>query(`SELECT m.id,m.fecha,m.descripcion,m.monto,m.moneda,t.nombre tipo,c.nombre categoria,
 COALESCE(o.nombre,d.nombre) cuenta_origen,d.nombre cuenta_destino, (l.movimiento_id IS NULL AND t.nombre<>'TRANSFERENCIA') editable
 FROM movimientos m JOIN tipos_movimiento t ON t.id=m.tipo_movimiento_id
 LEFT JOIN categorias c ON c.id=m.categoria_id LEFT JOIN cuentas o ON o.id=m.cuenta_origen_id LEFT JOIN cuentas d ON d.id=m.cuenta_destino_id
 LEFT JOIN fin_movimiento_vinculos l ON l.movimiento_id=m.id
 WHERE m.usuario_id=$1 AND m.deleted_at IS NULL AND ($2::text IS NULL OR to_char(m.fecha AT TIME ZONE 'America/Guayaquil','YYYY-MM')=$2)
 AND ($3::int IS NULL OR $3 IN (m.cuenta_origen_id,m.cuenta_destino_id)) ORDER BY m.fecha DESC,m.id DESC`,[u,q.mes?v.month(q.mes):null,q.cartera?v.id(q.cartera):null]);
exports.download=async(req,res)=>{
 const data=await exports.history(req.usuario.id,req.query);
 const lines=[['Fecha','Tipo','Cartera','Destino','Categoría','Monto','Moneda','Descripción'],...data.map(m=>[new Date(m.fecha).toISOString().slice(0,10),m.tipo,m.cuenta_origen,m.cuenta_destino,m.categoria,m.monto,m.moneda,m.descripcion])];
 if(req.query.formato==='pdf'){
 const doc=new (require('pdfkit'))({margin:40});
 res.attachment('movimientos.pdf');doc.pipe(res);doc.fontSize(17).text('Movimientos personales').moveDown();
 for(const row of lines)doc.fontSize(10).text(row.join('  |  ')).moveDown(.5);
 doc.end();return;
 }
 const escape=x=>'"'+String(x??'').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"';
 res.attachment('movimientos.csv').send('\uFEFF'+lines.map(row=>row.map(escape).join(',')).join('\r\n'));
};
