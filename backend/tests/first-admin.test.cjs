const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DB_ENGINE='pglite';
process.env.PGLITE_DATA_DIR='memory://';
const db=require('../src/config/db');
const firstAdmin=require('../scripts/first-admin.cjs');

test('RF-02 RF-03 RF-10 | el alta inicial es única, revoca sesiones y deja registro',async t=>{
  t.after(()=>db.pool.end());
  await require('../scripts/init-local').initialize();
  await db.query("INSERT INTO usuarios(nombre,correo) VALUES('Prueba','admin@example.test'),('Otra','otra@example.test')");
  await assert.rejects(firstAdmin('ausente@example.test'),/activa/);
  await firstAdmin('admin@example.test');
  await assert.rejects(firstAdmin('otra@example.test'),/Ya existe/);
  const {rows}=await db.query("SELECT u.correo,u.token_version FROM usuarios u JOIN auditoria a ON a.entidad_id=u.id WHERE u.rol='ADMINISTRADOR' AND a.accion='ADMIN_INICIAL'");
  assert.equal(rows.length,1);
  assert.equal(rows[0].correo,'admin@example.test');
  assert.ok(rows[0].token_version>0);
});
