# Preparación técnica de develop

Corte del 24 de diciembre de 2026. Los identificadores remiten a [ejecuciones](RESULTADOS_PRUEBAS.md). La verificación se limita a los casos indicados.

| ID | Estado | Evidencia o brecha |
|---|---|---|
RF-01 | Implementado y verificado | B, X y F. Registro, sesión y rechazo de datos inválidos
RF-02 | Implementado y verificado | B, P y X. Administración, usuario y colaboración contextual con revocación
RF-03 | Implementado y verificado | B y P. Estados y límites administrativos
RF-04 | Implementado y verificado | B y X. Ingresos, gastos, transferencias, presupuesto, ahorro y colaboración
RF-05 | Implementado y verificado | B. Saldo, moneda y duplicados
RF-06 | Implementado y verificado | P, B y F. Reversión y reintento
RF-07 | Implementado y verificado | Índice técnico por función evaluada y comprobación de rutas en B
RF-08 | Implementado y verificado | B y F. Datos de entrada y montos
RF-09 | Implementado y verificado | B y F. Errores controlados y respuesta perdida
RF-10 | Implementado y verificado | B. Registro interno y actividad de espacio
RF-11 | Implementado y verificado | X y B. Consultas por cuenta y espacio
RF-12 | Implementado y verificado | B y X. Indicadores y saldos. Exportación móvil fuera del caso
RF-13 | Implementado y verificado | B y X. Avisos internos e invitaciones al actualizar
RF-14 | Implementado y verificado | FX1 y B. Frankfurter en vivo y manejo de fallos. Groq, Google y correo sin prueba real
RNF-01 | Implementado parcialmente | B y P. Controles probados en casos concretos. Falta evaluación integral de riesgos
RNF-02 | Implementado y verificado | B y X. Aislamiento por titular y revocación
RNF-03 | Implementado y verificado | P y B. Atomicidad y concurrencia
RNF-04 | Implementado parcialmente | S1, 120/120 respuestas locales dentro de 1 s. Falta observación sostenida de la ruta financiera
RNF-05 | Implementado parcialmente | L1 mide recuperación controlada. Faltan intervalos de fallos naturales
RNF-06 | Implementado y verificado | L1, p95 de 471,70 ms bajo el umbral local de 500 ms para cuatro transferencias simultáneas
RNF-07 | Implementado parcialmente | W2, X2, F2 y A2. Falta evaluación con usuarios
RNF-08 | Implementado y verificado | W, W2 y X2. Chrome y Edge a 1350 y 390 px
RNF-09 | Implementado y verificado | X2 y A2. Alcance declarado Android API 37 emulado, 720×1560
RNF-10 | Implementado y verificado | Compilaciones, análisis F, scripts y documentación modular
RNF-11 | Implementado parcialmente | Relación técnica por pruebas. Falta cadena formal
RNF-12 | Implementado y verificado | P y F. Fallo intermedio y recuperación tras reinicio
RNF-13 | Implementado parcialmente | Resultados locales y referencias Git. Falta expediente completo versionado

## Índice de comprobaciones por función

Los enlaces abren las pruebas de las versiones evaluadas. B corresponde a la suite del backend. X2 comprueba las interfaces de Edge y Flutter. Los resultados y el alcance se detallan en [ejecuciones](RESULTADOS_PRUEBAS.md).

| Función evaluada | Requisitos | Ejecución y código |
|---|---|---|
|Inicio de sesión y panel|RF-01, RF-12|[X2 · línea 89](../mobile/integration_test/cross_test.dart#L89)|
|Registro móvil y cierre de sesión|RF-01, RF-08|[X2 · línea 142](../mobile/integration_test/cross_test.dart#L142)|
|Recuperación y uso único del código|RF-01, RF-09|[B · línea 36](../backend/tests/core.test.js#L36)|
|Caducidad de credenciales|RF-01, RF-02|[B · línea 42](../backend/tests/core.test.js#L42)|
|Acceso administrativo|RF-02, RF-03, RF-10|[B · línea 21](../backend/tests/platform.test.cjs#L21)|
|Cambio de estado de usuario|RF-02, RF-03|[B · línea 43](../backend/tests/core.test.js#L43)|
|Perfil|RF-03, RF-08|[B · línea 32](../backend/tests/core.test.js#L32)|
|Contraseña y revocación de sesiones|RF-01, RF-03|[B · línea 55](../backend/tests/core.test.js#L55)|
|Configuración y preferencias|RF-02, RF-03|[B · línea 48](../backend/tests/currency.test.cjs#L48)|
|Apertura de cartera|RF-04, RF-05|[B · línea 19](../backend/tests/finance.test.js#L19)|
|Ingreso y gasto sincronizados|RF-04, RF-11|[X2 · línea 94](../mobile/integration_test/cross_test.dart#L94)|
|Edición y anulación|RF-04, RF-05|[B · línea 29](../backend/tests/core.test.js#L29)|
|Saldo insuficiente y concurrencia|RF-05, RF-06|[B · línea 27](../backend/tests/core.test.js#L27)|
|Gastos en lote|RF-04, RF-09|[B · línea 11](../backend/tests/quick-expenses.test.cjs#L11)|
|Transferencia y reversión|RF-05, RF-06, RF-09|[B · línea 52](../backend/tests/platform.test.cjs#L52)|
|Transferencia entre divisas|RF-04, RF-05, RF-06|[B · línea 160](../backend/tests/multidivisa.test.cjs#L160)|
|Presupuesto y categorías|RF-04, RF-05|[B · línea 22](../backend/tests/finance.test.js#L22)|
|Meta y aporte sincronizado|RF-04, RF-06|[X2 · línea 117](../mobile/integration_test/cross_test.dart#L117)|
|Límite de ahorro|RF-05, RF-06|[B · línea 55](../backend/tests/finance.test.js#L55)|
|Deuda y abono|RF-04, RF-05|[B · línea 42](../backend/tests/finance.test.js#L42)|
|Cobro y aislamiento|RF-02, RF-04|[B · línea 52](../backend/tests/finance.test.js#L52)|
|Recordatorios recurrentes|RF-04, RF-05|[B · línea 27](../backend/tests/finance.test.js#L27)|
|Panel y alertas presupuestarias|RF-12, RF-13|[B · línea 67](../backend/tests/finance.test.js#L67)|
|Espacio, invitación y permisos|RF-02, RF-04, RF-13|[B · línea 25](../backend/tests/platform.test.cjs#L25)|
|Aceptación, operación compartida y revocación|RF-02, RF-04, RF-06|[X2 · línea 153](../mobile/integration_test/cross_test.dart#L153)|
|Historial y recibos|RF-10, RF-11|[B · línea 64](../backend/tests/platform.test.cjs#L64)|
|Exportación e informes|RF-11, RF-12|[B · línea 139](../backend/tests/currency.test.cjs#L139)|
|Consulta al asistente local|RF-11, RF-12|[X2 · línea 137](../mobile/integration_test/cross_test.dart#L137)|
|Proveedor externo y tasa inválida|RF-09, RF-14|[B · línea 62](../backend/tests/multidivisa.test.cjs#L62)|
|Inventario de rutas de API|RF-07|[B · línea 75](../backend/tests/platform.test.cjs#L75)|
