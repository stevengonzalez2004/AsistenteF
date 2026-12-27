const swagger=require('swagger-ui-express');
const bodies={
 login:'correo password',registro:'correo password nombre moneda fechaNacimiento',register:'correo password nombre moneda fechaNacimiento',
 'recuperar-password':'correo','verificar-codigo':'correo codigoIngresado','cambiar-password':'correo resetToken nuevaContrasena',
 'verify-setup':'code','verify-login':'mfa_token code','disable':'password code',
 refresh:'refreshToken',google:'credential',preguntar:'pregunta',procesar:'texto',password:'passwordActual nuevaPassword',perfil:'nombre fechaNacimiento',
 'vincular-google':'credential',avatar:'imagen',preferencias:'moneda',configuracion:'tema color_principal nombre_sistema',
 movimientos:'tipo monto categoria cuenta_origen cuenta_destino descripcion metodo_pago',cuentas:'nombre',
 carteras:'nombre saldo_inicial moneda cerrar',conversion:'moneda_destino confirmar tasa idempotencia',
 transferencias:'origen_id destino_id monto descripcion idempotencia confirmar tasa','carga-rapida':'texto cuenta_id idempotencia',
 presupuestos:'mes limite categoria_id moneda',recurrentes:'nombre monto tipo frecuencia proxima_fecha cuenta_id categoria_id',confirmar:'fecha_prevista confirmar',
 deudas:'nombre contraparte tipo monto fecha_vencimiento moneda',abonos:'cuenta_id monto idempotencia',
 metas:'nombre objetivo fecha_objetivo moneda',aportes:'cuenta_id monto idempotencia',grupos:'nombre moneda accion usuario_id',miembros:'correo escritura',
 gastos:'descripcion monto fecha idempotencia',liquidaciones:'hacia_id monto confirmar idempotencia',invitaciones:'estado',
 recursos:'tipo nombre objetivo',operaciones:'tipo descripcion monto cartera_id recurso_id idempotencia',avisos:'id todos alertas',usuarios:'rol'
};
const samples={correo:'ejemplo@example.test',nombre:'Prueba local',moneda:'USD',monto:'15.25',tipo:'GASTO',origen_id:1,destino_id:2,fecha:'2026-06-10',mes:'2026-06',idempotencia:'prueba-unica-01',pregunta:'¿Cuánto gasté?',rol:'USUARIO',estado:'ACEPTADA',code:'123456',mfa_token:'jwt-temporal-mfa'};
const descriptions={auth:'Credenciales y sesión',finanzas:'Recursos del titular. En espacios se verifica membresía activa, escritura para operar y propiedad para administrar.',usuarios:'Perfil propio o administración de estados y roles',movimientos:'Libro personal',reportes:'Informes del titular o agregados administrativos',ia:'Análisis privado de solo lectura',configuracion:'Marca y preferencias del sistema',tasas:'Actualización programada con secreto independiente'};
function spec(router){
 const paths={};
 for(const [prefix,r] of Object.entries(router.modules)){
 for(const layer of r.stack){
 const route=layer.route;
 if(!route)continue;
 const path=('/'+prefix+route.path).replace(/\/$/,'').replace(/:(\w+)/g,'{$1}');
 const parts=path.split('/').filter(x=>x&&!x.startsWith('{'));
 const last=parts.at(-1),topic=last==='preview'?parts.at(-2):last;
 const admin=prefix==='usuarios'&&parts[1]!=='me'||prefix==='reportes'&&!['hoy','mes','balance','categorias'].includes(last)||path==='/configuracion/admin';
 for(const method of Object.keys(route.methods)){
 const parameters=[...path.matchAll(/\{(\w+)\}/g)].map(([,name])=>({name,in:'path',required:true,schema:{type:name==='id'?'integer':'string'}}));
 const fields=({panel:'mes moneda',historial:'mes cartera',conversion:'moneda',usuarios:'page limit q rol estado',buscar:'correo',presupuestos:'mes',movimientos:'page limit q',generar:'tipo moneda anio',exportar:prefix==='reportes'?'tipo formato moneda anio':'mes cartera formato','dashboard-admin':'moneda',auditoria:'page limit accion entidad'})[last];
 if(method==='get'&&fields)for(const name of fields.split(' '))parameters.push({name,in:'query',schema:{type:'string'}});
 const op={tags:[prefix],summary:method.toUpperCase()+' · '+parts.slice(1).join(' / ') + (parts.length===1?prefix:''),description:((admin||prefix==='configuracion'&&method==='put')?'ADMINISTRADOR. ':'')+descriptions[prefix],
 security:prefix==='auth'&&!['logout','perfil','setup','verify-setup','disable'].includes(last)||path==='/configuracion'&&method==='get'?[]:[{bearer:[]}],parameters,
 responses:{200:{description:'Operación completada'},201:{description:'Registro creado'},...Object.fromEntries([400,401,403,404,409,429,500,503].map((n,i)=>[n,{description:['Validación','Sesión requerida','Acceso denegado','No encontrado','Conflicto','Límite de peticiones','Error interno','Servicio no disponible'][i],content:{'application/json':{schema:{$ref:'#/components/schemas/Error'}}}}]))}};
 if(['finanzas','movimientos'].includes(prefix)&&method!=='get')parameters.push({name:'Idempotency-Key',in:'header',schema:{type:'string',minLength:8,maxLength:80},description:'Referencia única del cliente. Consultar /finanzas/operaciones/{clave} antes de repetir.'});
 if(['post','put','patch'].includes(method)&&bodies[topic]){
 const properties={};
 for(const field of bodies[topic].split(' ')){
 const type=['confirmar','todos','alertas','escritura','cerrar'].includes(field)?'boolean':field.endsWith('_id')||field==='id'?'integer':'string';
 properties[field]={type,example:samples[field]};
 }
 op.requestBody={content:{'application/json':{schema:{type:'object',properties}}}};
 }
 (paths[path]??={})[method]=op;
 }
 }
 }
 paths['/health']={get:{summary:'Disponibilidad de la API',responses:{200:{description:'API disponible'}}}};
 return {openapi:'3.0.3',info:{title:'Asistente Financiero',version:require('../package.json').version},servers:[{url:'/api'}],paths,components:{securitySchemes:{bearer:{type:'http',scheme:'bearer',bearerFormat:'JWT'}},schemas:{Error:{type:'object',properties:{message:{type:'string'},code:{type:'string'}}}}}};
}
module.exports=(app,router)=>{
 if(process.env.NODE_ENV==='production'||process.env.APP_MODE==='cloud')return;
 const doc=spec(router);
 app.get('/api/openapi.json',(_,res)=>res.json(doc));
 app.use('/api/docs',swagger.serve,swagger.setup(doc,{swaggerOptions:{validatorUrl:null,persistAuthorization:false}}));
};
module.exports.spec=spec;
