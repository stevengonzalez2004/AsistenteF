// src/controllers/reportesController.js
const movimientosModel = require('../models/movimientosModel'); // Importado para extraer datos limpios para la Web
const logger = require('../utils/logger');

class ReportesController {
  async balanceWeb(req, res, next) {
    try {
      // El ID real de PostgreSQL ya viene inyectado gracias al auth.middleware
      const usuarioId = req.usuario.id;

      const balanceTotal = await movimientosModel.obtenerBalanceTotal(usuarioId);
      const balances = await movimientosModel.obtenerBalancesPorMoneda(usuarioId);
      const cuentas = await movimientosModel.listarCuentas(usuarioId);

      return res.status(200).json({
        success: true,
        balance_total: balanceTotal,
        balances_por_moneda: balances,
        cuentas: cuentas
      });
    } catch (error) {
      logger.error('Error al obtener balance (web):', error);
      next(error);
    }
  }

  /**
   * Devuelve el resumen de movimientos del dia del usuario autenticado.
   * @route GET /api/reportes/web/hoy
   */
  async hoyWeb(req, res, next) {
    try {
      const usuarioId = req.usuario.id;
      const movimientos = await movimientosModel.obtenerResumenHoy(usuarioId);

      return res.status(200).json({
        success: true,
        movimientos
      });
    } catch (error) {
      logger.error('Error al obtener resumen de hoy (web):', error);
      next(error);
    }
  }

  /**
   * Devuelve el resumen de movimientos del mes del usuario autenticado.
   * @route GET /api/reportes/web/mes
   */
  async mesWeb(req, res, next) {
    try {
      const usuarioId = req.usuario.id;
      const movimientos = await movimientosModel.obtenerResumenMes(usuarioId);

      return res.status(200).json({
        success: true,
        movimientos
      });
    } catch (error) {
      logger.error('Error al obtener resumen del mes (web):', error);
      next(error);
    }
  }

  /**
   * Devuelve los gastos por categoria del mes del usuario autenticado.
   * @route GET /api/reportes/web/categorias
   */
  async categoriasWeb(req, res, next) {
    try {
      const usuarioId = req.usuario.id;
      const categorias = await movimientosModel.obtenerGastosCategoriaMes(usuarioId);

      return res.status(200).json({
        success: true,
        categorias
      });
    } catch (error) {
      logger.error('Error al obtener gastos por categoria (web):', error);
      next(error);
    }
  }
}

module.exports = new ReportesController();
