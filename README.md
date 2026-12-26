# Asistente Financiero v2

## Ejecución local

Usa Node 24 y npm. Desde la raíz ejecuta una vez:

```sh
npm --prefix backend ci
npm --prefix frontend ci
node backend/scripts/configure.cjs
npm --prefix frontend run build
npm --prefix backend start
```

Abre http://127.0.0.1:3001 y registra una cuenta. El configurador crea backend/.env sin sobrescribirlo. Para editar la web ejecuta también `npm --prefix frontend start` y abre http://127.0.0.1:4201.

Para habilitar al primer administrador, verifica la identidad del titular de una cuenta registrada, detén el servidor y ejecuta desde backend `node scripts/first-admin.cjs correo@dominio.com` con su correo. Reinicia el servidor e inicia sesión de nuevo. Las demás altas se gestionan desde la administración.

## Arquitectura

Angular → /api → Express → servicios financieros → PostgreSQL. El modo local usa PGlite en backend/data/v2 con un solo proceso. El arranque aplica los SQL pendientes de database/migrations en orden y dentro de una transacción. Añade archivos numerados para cambios nuevos. Para PostgreSQL externo usa DB_ENGINE=postgres y DATABASE_URL de una base exclusiva vacía. En producción configura APP_MODE=cloud, orígenes HTTPS explícitos, TLS y secretos independientes de al menos 48 caracteres.

Usuarios poseen carteras, movimientos, presupuestos y metas. Las transferencias relacionan dos carteras y una clave de operación por usuario. Los grupos separan propietarios que incorporan miembros y participantes que comparten gastos. El administrador gestiona cuentas y estados. Los respaldos contienen datos sensibles y requieren custodia privada.

La IA externa es opcional. AI_PROVIDER=groq y GROQ_API_KEY habilitan el envío de consultas al proveedor. Verifica la política de datos antes de activarlo. Sin proveedor se mantienen los cálculos locales. Las tasas externas pueden quedar desactualizadas. Revisa la cotización antes de confirmar conversiones.

## Verificación

`npm --prefix backend test` ejecuta pruebas con datos ficticios aislados. `npm --prefix frontend test -- --watch=false --browsers=ChromeHeadless` requiere Chrome. Usa main para integraciones verificadas y develop para cambios en curso.

## Android

Flutter y Dart 3.12 o posterior, Android SDK y JDK 17 o posterior. Desde mobile ejecuta `flutter pub get`, `flutter analyze`, `flutter test` y `flutter build apk --debug`. Para probar con el servidor local iniciado y un emulador o dispositivo autorizado conectado por USB, ejecuta `adb reverse tcp:3001 tcp:3001` y `flutter run`. Fuera de depuración define `--dart-define=API_URL=https://tu-dominio/api`. Configura firma propia antes de distribuir.

Usa la misma cuenta en web y Android. Tras cada operación externa actualiza el panel. Flutter incluye movimientos, presupuestos, aportes, deudas, recordatorios, informes, invitaciones, notificaciones y asistente. Ante pérdida de respuesta consulta la operación pendiente antes de repetirla. No hay cola de pagos desconectados.

El administrador gestiona cuentas y estados. El usuario administra sus recursos y puede conceder permisos de colaborador dentro de cada espacio. La administración global no concede acceso a movimientos privados ajenos.

## Documentación técnica

- [Instalación y arranque en Windows](docs/INSTALACION.md) y [compilación Android](docs/COMPILACION_MOVIL.md)
- [Arquitectura](docs/ARQUITECTURA.md), [datos](docs/MODELO_DATOS.md), [API](docs/API.md) y [permisos](docs/ROLES_PERMISOS.md)
- [Desarrollo](docs/ESTADO_DESARROLLO.md), [requisitos](docs/ESTADO_REQUISITOS.md) y [resultados](docs/RESULTADOS_PRUEBAS.md)

## Procesos y pruebas

- RF-01 a RF-03, RF-08 a RF-10. Sesión, permisos, validación, errores y registro interno en backend/tests/core.test.js, validacion.test.cjs y errors.test.js.
- RF-04 a RF-06, RF-13. Transferencias, presupuestos, alertas, deudas, ahorro y reparto de gastos en finance.test.js, multidivisa.test.cjs y core.test.js. Una transferencia repetida con la misma clave debe generar un solo movimiento. Saldo insuficiente debe dejar ambas carteras intactas.
- RF-07, RF-11 y RF-12. Consultas, filtros, reportes y pruebas de componentes en frontend/src/app y backend/tests/currency.test.cjs.
- RF-14. Fallos del proveedor en ia-local.test.cjs. El proveedor de tasas Frankfurter recibe consultas de divisas. FX_PROVIDER=off desactiva su actualización.
