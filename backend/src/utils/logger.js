// Do not serialize raw errors, request bodies or credentials.
function log(level,message,details){
 const safe=String(message).replace(/\S+@\S+/g,'[correo]').replace(/Bearer\s+\S+/ig,'[sesión]');
 console[level](new Date().toISOString(),safe,details?.code||'');
}
module.exports={info:m=>log('info',m),warn:(m,d)=>log('warn',m,d),error:(m,d)=>log('error',m,d),debug:()=>{}};
