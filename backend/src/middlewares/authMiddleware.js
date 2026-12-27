const jwt=require('jsonwebtoken');
const db=require('../config/db');
exports.verificarToken=async(req,res,next)=>{
 const token=/^Bearer (\S+)$/i.exec(req.headers.authorization||'')?.[1];
 if(!token)return res.status(401).json({message:'Inicia sesión para continuar.'});
 let payload;
 try{payload=jwt.verify(token,process.env.JWT_SECRET,{algorithms:['HS256']});}
 catch{return res.status(401).json({message:'Tu sesión expiró. Inicia sesión nuevamente.',code:'SESSION_EXPIRED'});}
 if (!payload.iat || Date.now()/1000 >= payload.iat + 1800) return res.status(401).json({message:'Tu sesión expiró. Inicia sesión nuevamente.',code:'SESSION_EXPIRED'});
 if (payload.scope === 'mfa_pending') return res.status(401).json({message:'Se requiere completar la verificación de doble factor (MFA).',code:'MFA_REQUIRED'});
 if (payload.scope !== undefined && payload.scope !== 'session') return res.status(401).json({message:'Token inválido para esta operación.',code:'INVALID_TOKEN_SCOPE'});
 try{
  const u=(await db.query('SELECT id,correo,rol,moneda,token_version,COALESCE(mfa_enabled,FALSE) AS mfa_enabled FROM usuarios WHERE id=$1 AND deleted_at IS NULL',[payload.id])).rows[0];
  if(!u||Number(payload.version??-1)!==u.token_version)return res.status(401).json({message:'Tu sesión ya no es válida. Inicia sesión nuevamente.',code:'SESSION_EXPIRED'});
  req.usuario={...payload,...u,mfa_enabled:Boolean(u.mfa_enabled)};next();
 }catch(error){next(error);}
};
exports.verificarAdmin=(req,res,next)=>{if(!['ADMIN','ADMINISTRADOR'].includes(req.usuario?.rol))return res.status(403).json({message:'Se requieren permisos de administrador.'});next();};
exports.verificarAuditorOAdmin=(req,res,next)=>{
 if(!['ADMIN','ADMINISTRADOR','AUDITOR'].includes(String(req.usuario?.rol||'').toUpperCase()))return res.status(403).json({success:false,message:'Se requieren permisos de auditoría o administración.',code:'FORBIDDEN_ROLE'});
 next();
};
exports.bloquearEscrituraAuditor=(req,res,next)=>{
 if(String(req.usuario?.rol||'').toUpperCase()==='AUDITOR'&&!['GET','HEAD','OPTIONS'].includes(req.method.toUpperCase()))return res.status(403).json({success:false,message:'El rol AUDITOR es de solo lectura y no permite modificar recursos.',code:'AUDITOR_READ_ONLY'});
 next();
};
