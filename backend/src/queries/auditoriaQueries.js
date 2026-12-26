module.exports = {
    /**
     * Inserta una entrada de auditoría.
     */
    INSERTAR: `
        INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, ip)
        VALUES ($1, $2, $3, $4, $5, $6);
    `,
};
