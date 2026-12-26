const express = require('express');
const router = express.Router();
const usuariosController = require('../controllers/usuariosController');
const { verificarToken, verificarAdmin, verificarAuditorOAdmin, bloquearEscrituraAuditor } = require('../middlewares/authMiddleware');
const asyncHandler = require('../utils/asyncHandler');
const { validarCampos } = require('../middlewares/validadorMiddleware');
const {
    validarIdUsuario,
    validarIdUsuarioYMovimiento,
    validarMontoMovimientoUsuario,
    validarPasswordUsuario,
} = require('../validators/usuariosValidators');

// Rutas de autogestión de perfil (accesible por cualquier usuario autenticado)
router.get('/me/perfil', verificarToken, asyncHandler(usuariosController.obtenerMiPerfil));
router.put('/me/perfil', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.actualizarMiPerfil));
router.put('/me/password', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.cambiarMiPassword));
router.post('/me/vincular-google', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.vincularGoogleMiPerfil));
router.delete('/me/vincular-google', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.desvincularGoogleMiPerfil));
router.post('/me/avatar', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.subirAvatarCloudinary));
router.delete('/me/avatar', verificarToken, bloquearEscrituraAuditor, asyncHandler(usuariosController.eliminarAvatar));

router.get('/', verificarToken, verificarAuditorOAdmin, asyncHandler(usuariosController.listarUsuarios));
router.get('/buscar', verificarToken, verificarAuditorOAdmin, asyncHandler(usuariosController.buscarUsuariosPorCorreo));





router.use(['/:id/cuentas','/:id/estadisticas','/:id/movimientos','/:id/password'],verificarToken,(req,res)=>res.status(403).json({message:'Operación privada.'}));
router.get('/:id', verificarToken, verificarAuditorOAdmin, validarIdUsuario, validarCampos, asyncHandler(usuariosController.obtenerUsuarioPorId));
router.put('/:id/reactivar', verificarToken, verificarAdmin, validarIdUsuario, validarCampos, asyncHandler(usuariosController.reactivarUsuario));

router.put('/:id', verificarToken, verificarAdmin, validarIdUsuario, validarCampos, asyncHandler(usuariosController.actualizarUsuario));
router.delete('/:id', verificarToken, verificarAdmin, validarIdUsuario, validarCampos, asyncHandler(usuariosController.deshabilitarUsuario));

module.exports = router;
