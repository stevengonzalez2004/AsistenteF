// src/routes/reportesRoutes.js
const express = require('express');
const router = express.Router();
const reportesController = require('../controllers/reportesController');
const adminController = require('../controllers/adminController');
const reportesAdminController = require('../controllers/reportesAdminController');
const { verificarToken, verificarAdmin } = require('../middlewares/authMiddleware');
const asyncHandler = require('../utils/asyncHandler');

// ==========================================
// RUTAS PARA LA WEB / ANGULAR (Protegidas)
// ==========================================
// El middleware 'verificarToken' bloquea la petición si no hay un JWT válido.
// Si es válido, inyecta el 'usuario.id' y pasa al controlador '...Web'.
router.get('/web/hoy', verificarToken, asyncHandler(reportesController.hoyWeb));
router.get('/web/mes', verificarToken, asyncHandler(reportesController.mesWeb));
router.get('/web/balance', verificarToken, asyncHandler(reportesController.balanceWeb));
router.get('/web/categorias', verificarToken, asyncHandler(reportesController.categoriasWeb));
router.get('/web/metricas-globales', verificarToken, verificarAdmin, asyncHandler(adminController.verMetricas));
router.get('/web/dashboard-admin', verificarToken, verificarAdmin, asyncHandler(adminController.verDashboardAdmin));

// ==========================================
// MÓDULO DE REPORTES (Administración, protegidas)
// ==========================================
router.use('/admin',verificarToken,verificarAdmin,(req,res,next)=>{
 if(!['ingresos-mensuales','gastos-mensuales','balance-mensual','balance-anual','comparativas','top-categorias'].includes(req.query.tipo)||req.query.usuarioId!==undefined)
    return res.status(403).json({message:'Solo se permiten informes agregados.'});
 next();
});
router.get('/admin/generar', verificarToken, verificarAdmin, asyncHandler(reportesAdminController.generar));
router.get('/admin/exportar', verificarToken, verificarAdmin, asyncHandler(reportesAdminController.exportar));

module.exports = router;
