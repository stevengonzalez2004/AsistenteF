const express = require('express');
const router = express.Router();
const iaController = require('../controllers/iaController');
const asyncHandler = require('../utils/asyncHandler');
const { verificarToken, bloquearEscrituraAuditor } = require('../middlewares/authMiddleware');
const { validarCampos } = require('../middlewares/validadorMiddleware');
const { validarProcesarMensaje, validarPreguntar } = require('../validators/iaValidators');

router.get('/estado', verificarToken, (req, res) => res.json({success: true, data: require('../services/groqService').status()}));
router.post('/procesar', verificarToken, bloquearEscrituraAuditor, validarProcesarMensaje, validarCampos, asyncHandler(iaController.procesarMensaje));

// Módulo IA self-service (panel web): ambos roles, cada uno analiza solo sus propios datos.
const insights=require('../services/insights');
router.get('/historial',verificarToken,asyncHandler(async(req,res)=>res.json({success:true,data:await insights.history(req.usuario.id)})));
router.post('/preguntar',verificarToken,bloquearEscrituraAuditor,validarPreguntar,validarCampos,asyncHandler(async(req,res)=>res.json({success:true,data:await insights.answer(req.usuario.id,req.body.pregunta,true)})));
for(const section of ['analizar-gastos','analizar-ingresos','gastos-innecesarios','reporte','prediccion','consejos']){
 router.get('/'+section,verificarToken,asyncHandler(async(req,res)=>res.json({success:true,data:await insights.answer(req.usuario.id,section,false)})));
}
module.exports=router;
