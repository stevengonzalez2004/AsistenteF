const db = require('../src/config/db');

async function firstAdmin(email) {
  if (!email?.trim()) throw new Error('Indica el correo registrado.');
  return db.withTransaction(async client => {
    await client.query('LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE');
    const active = await client.query("SELECT id FROM usuarios WHERE rol IN ('ADMINISTRADOR') AND deleted_at IS NULL");
    if (active.rows.length) throw new Error('Ya existe un administrador activo.');
    const result = await client.query(
      "UPDATE usuarios SET rol='ADMINISTRADOR',token_version=token_version+1 WHERE lower(correo)=lower($1) AND deleted_at IS NULL RETURNING id",
      [email.trim()]
    );
    if (result.rows.length !== 1) throw new Error('No se encontró una cuenta activa única.');
    await client.query("INSERT INTO auditoria(accion,entidad,entidad_id) VALUES('ADMIN_INICIAL','usuarios',$1)", [result.rows[0].id]);
  });
}

if (require.main === module) {
  firstAdmin(process.argv[2]).then(() => console.log('Administrador habilitado. Inicia sesión de nuevo.'))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => db.pool.end());
}
module.exports = firstAdmin;
