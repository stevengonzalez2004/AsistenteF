# Windows

Desde la raíz con Node 24, npm, Flutter 3.44.4, JDK 17 o posterior, Android SDK y Chrome, ejecuta en PowerShell:

```powershell
.\local.ps1 instalar
.\local.ps1 migrar
.\INICIAR_LOCAL.cmd
```

El primer comando instala dependencias y genera backend/.env solo si falta. El segundo y el inicio aplican migraciones pendientes. No abras dos procesos contra el mismo directorio PGlite. Para desarrollo separado abre dos terminales con `.\local.ps1 api` y `.\local.ps1 web`. Puertos 3001 y 4201 respectivamente. Para la primera administración registra una cuenta, verifica su titular, detén el servidor y ejecuta desde backend `node scripts/first-admin.cjs correo@dominio.com`.

El configurador genera JWT_SECRET y REFRESH_JWT_SECRET independientes. En nube usa APP_MODE=cloud, DB_ENGINE=postgres, DATABASE_URL de una base exclusiva con TLS y APP_ORIGIN HTTPS. El proxy HTTPS debe dirigir /api a Express y servir Angular. En local DB_ENGINE=pglite y PGLITE_DATA_DIR=./data/v2.

Opcionales en backend/.env: AI_PROVIDER=groq con GROQ_API_KEY y GROQ_MODEL, SMTP_ENABLED=true con SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS y SMTP_FROM para recuperación, GOOGLE_ENABLED=true con GOOGLE_CLIENT_ID. FX_PROVIDER=off deshabilita la actualización de tasas. Nunca registres credenciales en Git.

Para verificar ejecuta `.\local.ps1 pruebas`. Las pruebas usan usuarios ficticios en memoria. Las copias de seguridad corresponden al operador del servidor. Detén PGlite antes de copiar su directorio completo y restringe el acceso. Para PostgreSQL utiliza respaldos del proveedor y ensaya la restauración en una instancia vacía.
