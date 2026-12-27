const express = require('express');
const router = express.Router();
// Nota: Asegúrate de que el nombre del archivo coincida con cómo lo guardaste en la carpeta controllers
const authController = require('../controllers/authControllers');
const usuariosController = require('../controllers/usuariosController');
const { verificarToken } = require('../middlewares/authMiddleware');
const asyncHandler = require('../utils/asyncHandler');
const { limiterAuth } = require('../middlewares/rateLimitMiddleware');
const { validarCampos } = require('../middlewares/validadorMiddleware');
const {
    validarLogin,
    validarRegistro,
    validarRecuperarPassword,
    validarVerificarCodigo,
    validarCambiarPassword,
    validarMfaVerifySetup,
    validarMfaVerifyLogin,
    validarMfaDisable,
} = require('../validators/authValidators');

// ==========================================
// RUTAS PÚBLICAS (Login y Registro)
// ==========================================
router.post('/login', limiterAuth, validarLogin, validarCampos, asyncHandler(authController.login));
router.get('/google/config', (req,res)=>res.json({enabled:process.env.GOOGLE_ENABLED==='true'&&Boolean(process.env.GOOGLE_CLIENT_ID),clientId:process.env.GOOGLE_ENABLED==='true'?process.env.GOOGLE_CLIENT_ID||null:null}));
router.post('/google', limiterAuth, asyncHandler(authController.loginConGoogle));
router.post('/register', limiterAuth, validarRegistro, validarCampos, asyncHandler(authController.registroPublico)); // Mantenida por compatibilidad
router.post('/registro', limiterAuth, validarRegistro, validarCampos, asyncHandler(authController.registroPublico));

// ==========================================
// RUTAS DE RECUPERACIÓN DE CONTRASEÑA
// ==========================================
router.post('/recuperar-password', limiterAuth, validarRecuperarPassword, validarCampos, asyncHandler(authController.solicitarRecuperacion));
router.post('/verificar-codigo', limiterAuth, validarVerificarCodigo, validarCampos, asyncHandler(authController.verificarCodigo));
router.post('/cambiar-password', limiterAuth, validarCambiarPassword, validarCampos, asyncHandler(authController.cambiarContrasena));

// ==========================================
// AUTENTICACIÓN DE DOS PASOS (MFA/2FA TOTP RFC 6238) Y PERFIL
// ==========================================
router.get('/perfil', verificarToken, asyncHandler(usuariosController.obtenerMiPerfil));
router.post('/mfa/setup', verificarToken, asyncHandler(authController.mfaSetup));
router.post('/mfa/verify-setup', verificarToken, validarMfaVerifySetup, validarCampos, asyncHandler(authController.mfaVerifySetup));
router.post('/mfa/verify-login', limiterAuth, validarMfaVerifyLogin, validarCampos, asyncHandler(authController.mfaVerifyLogin));
router.post('/mfa/disable', verificarToken, validarMfaDisable, validarCampos, asyncHandler(authController.mfaDisable));

// ==========================================
// REFRESH TOKEN (sin limiterAuth: se llama legitimamente cada ~30 min por sesion activa)
// ==========================================
// RF-01. Revoca también las sesiones abiertas en otros dispositivos.
router.post('/logout', verificarToken, asyncHandler(async (req,res)=>{
    const {id,token_version}=req.usuario;
    await require('../config/db').withTransaction(async client=>{
        const result=await client.query('UPDATE usuarios SET token_version=token_version+1 WHERE id=$1 AND token_version=$2',[id,token_version]);
        if(result.rowCount) await client.query("INSERT INTO auditoria(usuario_id,accion) VALUES($1,'LOGOUT')",[id]);
    });
    res.json({success:true});
}));

router.post('/refresh', asyncHandler(authController.refresh));

module.exports = router;
