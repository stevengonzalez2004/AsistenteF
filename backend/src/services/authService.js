const nodemailer = require('nodemailer');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { bad } = require('../utils/validation');
const logger = require('../utils/logger');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_TIMEOUT_MS = 10000;
const MAIL_UNAVAILABLE_MESSAGE = 'La recuperación por correo no está disponible en esta instalación. Contacta al administrador para habilitar el correo.';
const MAIL_SEND_ERROR_MESSAGE = 'No se pudo enviar el correo de recuperación en este momento. Inténtalo nuevamente más tarde.';
const RECOVERY_GENERIC_MESSAGE = 'Si el correo está registrado, recibirás un código de recuperación en unos minutos.';
const RECOVERY_SUBJECT = 'Recuperación de Asistente Financiero';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function escapeHtml(value) {
 return String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');
}

function getBrevoConfig(env = process.env) {
 const apiKey = String(env.BREVO_API_KEY || '').trim();
 const senderEmail = String(env.MAIL_FROM || env.BREVO_SENDER_EMAIL || env.SMTP_FROM || '').trim();
 const senderName = String(env.MAIL_FROM_NAME || 'Asistente Financiero').trim() || 'Asistente Financiero';
 if (apiKey && senderEmail) return { apiKey, senderEmail, senderName };
 return null;
}

function isMailConfigured(env = process.env) {
 return Boolean(getBrevoConfig(env) || env.SMTP_ENABLED === 'true');
}

function buildRecoveryHtml(mensaje) {
 return [
  '<!DOCTYPE html>',
  '<html lang="es"><body style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;line-height:1.5;">',
  '<div style="max-width:520px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:8px;">',
  '<h2 style="margin:0 0 12px;color:#1b365d;">Asistente Financiero</h2>',
  `<p style="margin:0 0 12px;">${escapeHtml(mensaje)}</p>`,
  '<p style="margin:0;color:#6b7280;font-size:13px;">Si no solicitaste este código, puedes ignorar este mensaje.</p>',
  '</div></body></html>',
 ].join('');
}

function extractBrevoErrorCode(rawBody) {
 if (!rawBody) return '';
 try {
  const parsed = JSON.parse(rawBody);
  const candidate = String(parsed?.code || '').trim();
  if (/^[A-Za-z0-9_-]{1,40}$/.test(candidate)) return candidate;
 } catch {}
 return '';
}

class AuthService {
 isMailConfigured(env = process.env) {
  return isMailConfigured(env);
 }

 async enviarCorreo(destinatario, mensaje) {
  const brevo = getBrevoConfig(process.env);
  if (brevo) {
   let res;
   try {
    res = await fetch(BREVO_API_URL, {
     method: 'POST',
     signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
     headers: {
      'api-key': brevo.apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
     },
     body: JSON.stringify({
      sender: { name: brevo.senderName, email: brevo.senderEmail },
      to: [{ email: destinatario }],
      subject: RECOVERY_SUBJECT,
      textContent: mensaje,
      htmlContent: buildRecoveryHtml(mensaje),
     }),
    });
   } catch (err) {
    const code = err?.name === 'TimeoutError'
     ? 'BREVO_TIMEOUT'
     : (err?.code || err?.name || 'BREVO_NETWORK_ERROR');
    logger.error('Error de red o timeout al enviar correo via Brevo HTTPS', { code });
    throw bad(MAIL_SEND_ERROR_MESSAGE, 503);
   }
   if (!res.ok) {
    const rawBody = await res.text().catch(() => '');
    const brevoCode = extractBrevoErrorCode(rawBody);
    logger.error(`Brevo HTTPS rechazo el envio de correo (HTTP ${res.status})`, { code: brevoCode || `HTTP_${res.status}` });
    throw bad(MAIL_SEND_ERROR_MESSAGE, 502);
   }
   return res.json().catch(() => ({}));
  }

  if (process.env.SMTP_ENABLED === 'true') {
   const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
   });
   return transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: destinatario,
    subject: RECOVERY_SUBJECT,
    text: mensaje,
   });
  }

  throw bad(MAIL_UNAVAILABLE_MESSAGE, 503);
 }

 async solicitarRecuperacion(correo) {
  if (!this.isMailConfigured()) throw bad(MAIL_UNAVAILABLE_MESSAGE, 503);
  const code = crypto.randomInt(100000, 1000000).toString();
  const hash = await bcrypt.hash(code, 10);
  const upd = await db.query(
   'UPDATE usuarios SET codigo_recuperacion=$1,codigo_expiracion=NOW()+INTERVAL \'15 minutes\',codigo_verificacion=false,reset_token_hash=NULL,reset_token_expires=NULL WHERE lower(correo)=lower($2) AND deleted_at IS NULL RETURNING id',
   [hash, correo]
  );
  if (upd.rows.length > 0) {
   try {
    await this.enviarCorreo(correo, `Tu código es ${code}. Expira en 15 minutos.`);
   } catch (err) {
    await db.query(
     'UPDATE usuarios SET codigo_recuperacion=NULL,codigo_expiracion=NULL,codigo_verificacion=false WHERE id=$1 AND codigo_recuperacion=$2',
     [upd.rows[0].id, hash]
    ).catch(() => {});
    throw err;
   }
  }
  return { message: RECOVERY_GENERIC_MESSAGE };
 }
 async verificarCodigo(correo,codigoIngresado) {
  return db.withTransaction(async client=>{
   const u=(await client.query('SELECT * FROM usuarios WHERE lower(correo)=lower($1) AND deleted_at IS NULL FOR UPDATE',[correo])).rows[0];
   if(!u?.codigo_recuperacion || !u.codigo_expiracion || new Date(u.codigo_expiracion)<=new Date() || !await bcrypt.compare(codigoIngresado,u.codigo_recuperacion)) throw bad('Código inválido o expirado.',400);
   const resetToken=crypto.randomBytes(32).toString('hex');
   await client.query('UPDATE usuarios SET codigo_recuperacion=NULL,codigo_expiracion=NULL,codigo_verificacion=false,reset_token_hash=$1,reset_token_expires=NOW()+INTERVAL \'15 minutes\' WHERE id=$2',[digest(resetToken),u.id]);
   return {message:'Código verificado. Cambia tu contraseña dentro de 15 minutos.',resetToken};
  });
 }
 async cambiarContrasena(correo,hashNuevaPassword,resetToken) {
  if(typeof resetToken!=='string'||!/^[a-f0-9]{64}$/.test(resetToken)) throw bad('Autorización de recuperación inválida o expirada.',403);
  const result=await db.query('UPDATE usuarios SET password=$1,reset_token_hash=NULL,reset_token_expires=NULL,codigo_recuperacion=NULL,codigo_expiracion=NULL,codigo_verificacion=false,token_version=token_version+1 WHERE lower(correo)=lower($2) AND reset_token_hash=$3 AND reset_token_expires>NOW() AND deleted_at IS NULL RETURNING id',[hashNuevaPassword,correo,digest(resetToken)]);
  if(!result.rows.length) throw bad('Autorización de recuperación inválida, expirada o ya utilizada.',403);
  return {message:'Contraseña actualizada correctamente.'};
 }
}
module.exports=new AuthService();
