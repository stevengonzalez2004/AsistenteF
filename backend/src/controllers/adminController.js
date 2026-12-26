// src/controllers/adminController.js
const adminModel = require('../models/adminModel');
const logger = require('../utils/logger');
const db = require('../config/db');

class AdminController {
    /**
     * Obtiene métricas globales de la aplicación (Solo para Administradores).
     * @route GET /api/reportes/web/metricas-globales
     */
    async verMetricas(req, res, next) {
        try {
            logger.info(`El administrador con ID ${req.usuario.id} está consultando las métricas globales.`);
            
            // Llamamos al modelo para que haga el conteo en la base de datos
            const metricas = await adminModel.obtenerEstadisticasGenerales(require('../finance/currency').validate(req.query.moneda));

            return res.status(200).json({
                success: true,
                mensaje: 'Métricas obtenidas correctamente',
                data: metricas
            });

        } catch (error) {
            logger.error('Error al obtener métricas de administrador:', error);
            next(error);
        }
    }

    /**
     * Obtiene el payload completo del Dashboard Administrativo: KPIs globales,
     * actividad reciente, series para gráficos y estado de servidor/base de datos.
     * @route GET /api/reportes/web/dashboard-admin
     */
    async verDashboardAdmin(req, res, next) {
        try {
            logger.info(`El administrador con ID ${req.usuario.id} está consultando el dashboard global.`);

            const [metricas, pingRes] = await Promise.all([
                adminModel.obtenerMetricasDashboard(require('../finance/currency').validate(req.query.moneda)),
                db.query('SELECT 1 AS ok'),
            ]);

            return res.status(200).json({
                success: true,
                mensaje: 'Dashboard obtenido correctamente',
                data: {
                    ...metricas,
                    servidor: {
                        estado: 'UP',
                        uptimeSegundos: process.uptime(),
                        timestamp: new Date().toISOString(),
                    },
                    baseDatos: {
                        estado: pingRes.rows[0].ok === 1 ? 'UP' : 'DOWN',
                    },
                },
            });
        } catch (error) {
            logger.error('Error al obtener el dashboard de administrador:', error);
            next(error);
        }
    }

    /**
     * Consulta la bitácora de auditoría paginada con resumen global.
     * Accesible para AUDITOR y ADMINISTRADOR (solo lectura, sin secretos ni credenciales).
     * @route GET /api/reportes/auditoria
     */
    async verBitacoraAuditoria(req, res, next) {
        try {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
            const offset = (page - 1) * limit;
            const accion = typeof req.query.accion === 'string' ? req.query.accion.trim() : '';
            const entidad = typeof req.query.entidad === 'string' ? req.query.entidad.trim() : '';

            const condiciones = [];
            const params = [];
            if (accion) {
                params.push(accion);
                condiciones.push(`a.accion = $${params.length}`);
            }
            if (entidad) {
                params.push(entidad);
                condiciones.push(`a.entidad = $${params.length}`);
            }
            const whereSql = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

            const limitIdx = params.length + 1;
            const offsetIdx = params.length + 2;

            const [
                totalGlobalRes,
                ultimas24hRes,
                rolesRes,
                accionesFrecuentesRes,
                totalFiltradoRes,
                eventosRes,
            ] = await Promise.all([
                db.query('SELECT COUNT(*)::int AS total FROM auditoria'),
                db.query("SELECT COUNT(*)::int AS total FROM auditoria WHERE creado_en >= NOW() - INTERVAL '24 hours'"),
                db.query('SELECT rol, COUNT(*)::int AS cantidad FROM usuarios WHERE deleted_at IS NULL GROUP BY rol'),
                db.query('SELECT accion, COUNT(*)::int AS cantidad FROM auditoria GROUP BY accion ORDER BY cantidad DESC, accion ASC LIMIT 8'),
                db.query(`SELECT COUNT(*)::int AS total FROM auditoria a ${whereSql}`, params),
                db.query(
                    `SELECT
                        a.id,
                        a.usuario_id,
                        u.nombre AS usuario_nombre,
                        u.correo AS usuario_correo,
                        u.rol AS usuario_rol,
                        a.accion,
                        a.entidad,
                        a.entidad_id,
                        a.detalle,
                        a.creado_en
                     FROM auditoria a
                     LEFT JOIN usuarios u ON u.id = a.usuario_id
                     ${whereSql}
                     ORDER BY a.creado_en DESC, a.id DESC
                     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
                    [...params, limit, offset]
                ),
            ]);

            const usuariosPorRol = { USUARIO: 0, ADMINISTRADOR: 0, AUDITOR: 0 };
            for (const row of rolesRes.rows) {
                const key = row.rol === 'ADMIN' ? 'ADMINISTRADOR' : row.rol;
                if (Object.prototype.hasOwnProperty.call(usuariosPorRol, key)) {
                    usuariosPorRol[key] += Number(row.cantidad) || 0;
                }
            }

            const sensitiveKeyRe = /(pass(word)?|contrasen|token|secret|hash|codigo|api_?key|credential)/i;
            const sanitizarDetalle = (valor) => {
                if (!valor || typeof valor !== 'object') return valor ?? null;
                if (Array.isArray(valor)) return valor.map(sanitizarDetalle);
                const limpio = {};
                for (const [k, v] of Object.entries(valor)) {
                    if (sensitiveKeyRe.test(k)) continue;
                    limpio[k] = sanitizarDetalle(v);
                }
                return limpio;
            };

            const eventos = eventosRes.rows.map((r) => ({
                id: r.id,
                usuario_id: r.usuario_id,
                usuario_nombre: r.usuario_nombre,
                usuario_correo: r.usuario_correo,
                usuario_rol: r.usuario_rol,
                accion: r.accion,
                entidad: r.entidad,
                entidad_id: r.entidad_id,
                detalle: sanitizarDetalle(r.detalle),
                creado_en: r.creado_en,
            }));

            return res.status(200).json({
                success: true,
                data: {
                    resumen: {
                        totalEventos: Number(totalGlobalRes.rows[0]?.total) || 0,
                        eventosUltimas24h: Number(ultimas24hRes.rows[0]?.total) || 0,
                        usuariosPorRol,
                        accionesFrecuentes: accionesFrecuentesRes.rows.map((r) => ({
                            accion: r.accion,
                            cantidad: Number(r.cantidad) || 0,
                        })),
                    },
                    eventos,
                    meta: {
                        total: Number(totalFiltradoRes.rows[0]?.total) || 0,
                        page,
                        limit,
                    },
                },
            });
        } catch (error) {
            logger.error('Error al consultar la bitácora de auditoría:', error);
            next(error);
        }
    }
}

module.exports = new AdminController();
