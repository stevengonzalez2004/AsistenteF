-- Migración 007: Autenticación de doble factor MFA/2FA (TOTP RFC 6238, CR-001)
-- Compatible con PGlite y PostgreSQL/Neon. 100% idempotente y retrocompatible.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_temp_secret TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_recovery_hashes TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_enabled_at TIMESTAMPTZ;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT;

CREATE INDEX IF NOT EXISTS usuarios_mfa_enabled_idx ON usuarios(mfa_enabled) WHERE mfa_enabled = TRUE;
