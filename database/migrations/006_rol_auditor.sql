-- Migración 006: Habilita el 3er rol global AUDITOR (solo lectura, RF-02)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'usuarios'::regclass AND conname = 'usuarios_rol_check'
  ) THEN
    ALTER TABLE usuarios DROP CONSTRAINT usuarios_rol_check;
  END IF;
  ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check
    CHECK (rol IN ('USUARIO', 'ADMINISTRADOR', 'AUDITOR'));
END $$;

CREATE INDEX IF NOT EXISTS usuarios_rol_idx ON usuarios(rol);
CREATE INDEX IF NOT EXISTS auditoria_accion_fecha_idx ON auditoria(accion, creado_en DESC);
