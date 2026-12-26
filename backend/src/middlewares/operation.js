const db=require('../config/db');
const {verificarToken}=require('./authMiddleware');
const {createHash}=require('node:crypto');

// Persist the receipt in the same transaction as the change. Never cache private responses.
module.exports=(req,res,next)=>{
 const key=req.get('Idempotency-Key');
 if(!key||!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
 if(!/^[A-Za-z0-9_-]{8,80}$/.test(key))return res.status(400).json({message:'Referencia inválida.'});
 const hash=createHash('sha256').update(JSON.stringify([req.method,req.originalUrl,req.body])).digest('hex');
 verificarToken(req,res,err=>{
  if(err)return next(err);
  if(String(req.usuario?.rol||'').toUpperCase()==='AUDITOR'){
   return res.status(403).json({success:false,message:'El rol AUDITOR es de solo lectura y no permite modificar recursos.',code:'AUDITOR_READ_ONLY'});
  }
  const send=res.json.bind(res);
  let response;
  db.withTransaction(async c=>{
   const args=[req.usuario.id,key,hash];
   const receipt=await c.query('INSERT INTO solicitudes(usuario_id,clave,huella) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING clave',args);
   if(!receipt.rows.length){
    const same=await c.query('SELECT 1 FROM solicitudes WHERE usuario_id=$1 AND clave=$2 AND huella=$3',args);
    response=same.rows.length?{success:true,data:{repetido:true}}:{message:'Referencia utilizada con otros datos.'};
    if(!same.rows.length)res.status(409);
    return;
   }
   await new Promise((resolve,reject)=>{
    res.json=data=>{
     response=data;
     if(res.statusCode>=400)reject(new Error('REJECTED'));else resolve();
     return res;
    };
    db.context.run(c,next);
   });
  }).then(()=>send(response)).catch(error=>{
    res.json=send;
    if(error.message==='REJECTED')return send(response);
    next(error);
  });
 });
};
