// src/models/auditoriaModel.js
const db = require('../config/db');
const auditoriaQueries = require('../queries/auditoriaQueries');

class AuditoriaModel {
    /**
     * Inserta una entrada de auditoría.
     * @param {object} datos
     * @param {number|null} datos.usuarioId
     * @param {string} datos.accion
     * @param {string|null} [datos.entidad]
     * @param {number|null} [datos.entidadId]
     * @param {object|null} [datos.detalle]
     * @param {string|null} [datos.ip]
     */
    async registrar({ usuarioId, accion, entidad, entidadId, detalle, ip }) {
        return db.query(auditoriaQueries.INSERTAR, [
            usuarioId ?? null,
            accion,
            entidad ?? null,
            entidadId ?? null,
            detalle ? JSON.stringify(detalle) : null,
            ip ?? null,
        ]);
    }
}
module.exports = new AuditoriaModel();
