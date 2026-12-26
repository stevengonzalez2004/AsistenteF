UPDATE usuarios SET rol='ADMINISTRADOR' WHERE rol='ADMIN';
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('USUARIO','ADMINISTRADOR'));

ALTER TABLE fin_miembros ADD COLUMN rol text NOT NULL DEFAULT 'COLABORADOR' CHECK(rol IN ('PROPIETARIO','COLABORADOR')),
 ADD COLUMN activo boolean NOT NULL DEFAULT true, ADD COLUMN escritura boolean NOT NULL DEFAULT true;
UPDATE fin_miembros m SET rol='PROPIETARIO' FROM fin_grupos g WHERE g.id=m.grupo_id AND g.propietario_id=m.usuario_id;
CREATE TABLE invitaciones(
 id serial PRIMARY KEY, grupo_id int NOT NULL REFERENCES fin_grupos, usuario_id int NOT NULL REFERENCES usuarios,
 escritura boolean NOT NULL, estado text NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE','ACEPTADA','RECHAZADA','CANCELADA')),
 fecha timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX invitacion_unica ON invitaciones(grupo_id,usuario_id) WHERE estado='PENDIENTE';
CREATE TABLE recursos_grupo(
 id serial PRIMARY KEY, grupo_id int NOT NULL REFERENCES fin_grupos, tipo text NOT NULL CHECK(tipo IN ('CARTERA','PRESUPUESTO','META')),
 nombre varchar(100) NOT NULL, objetivo numeric(15,2) CHECK(objetivo>0), saldo numeric(15,2) NOT NULL DEFAULT 0 CHECK(saldo>=0),
 UNIQUE(grupo_id,id), UNIQUE(grupo_id,tipo,nombre), CHECK((tipo='CARTERA')=(objetivo IS NULL)));
CREATE TABLE operaciones_grupo(
 id serial PRIMARY KEY, grupo_id int NOT NULL, usuario_id int NOT NULL REFERENCES usuarios, cartera_id int NOT NULL, recurso_id int,
 tipo text NOT NULL CHECK(tipo IN ('INGRESO','GASTO','APORTE')), monto numeric(15,2) NOT NULL CHECK(monto>0),
 descripcion varchar(250), clave text NOT NULL, fecha timestamptz NOT NULL DEFAULT now(),
 UNIQUE(grupo_id,usuario_id,clave), FOREIGN KEY(grupo_id,cartera_id) REFERENCES recursos_grupo(grupo_id,id),
 FOREIGN KEY(grupo_id,recurso_id) REFERENCES recursos_grupo(grupo_id,id));
CREATE TABLE avisos(id serial PRIMARY KEY, usuario_id int NOT NULL REFERENCES usuarios, clave text NOT NULL, mensaje text NOT NULL,
 leido boolean NOT NULL DEFAULT false, fecha timestamptz NOT NULL DEFAULT now(), UNIQUE(usuario_id,clave));
ALTER TABLE usuarios ADD COLUMN alertas boolean NOT NULL DEFAULT true;
CREATE TABLE conversaciones(id serial PRIMARY KEY,usuario_id int NOT NULL REFERENCES usuarios,pregunta text NOT NULL,respuesta text NOT NULL,fecha timestamptz DEFAULT now());
CREATE INDEX conversaciones_usuario ON conversaciones(usuario_id,id);
CREATE TABLE solicitudes(usuario_id int NOT NULL REFERENCES usuarios, clave text NOT NULL, huella text NOT NULL, fecha timestamptz DEFAULT now(),PRIMARY KEY(usuario_id,clave));

ALTER TABLE fin_presupuestos ALTER COLUMN categoria_id DROP NOT NULL;
CREATE UNIQUE INDEX presupuesto_general ON fin_presupuestos(usuario_id,mes) WHERE categoria_id IS NULL;

CREATE FUNCTION avisar_cuenta() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.usuario_id IS NOT NULL AND NEW.accion IN ('LOGIN','LOGIN_GOOGLE','LOGOUT') THEN
 INSERT INTO avisos(usuario_id,clave,mensaje) VALUES(NEW.usuario_id,'sesion-'||NEW.id,CASE WHEN NEW.accion='LOGOUT' THEN 'Sesiones cerradas' ELSE 'Nuevo inicio de sesión' END) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aviso_cuenta AFTER INSERT ON auditoria FOR EACH ROW EXECUTE FUNCTION avisar_cuenta();
