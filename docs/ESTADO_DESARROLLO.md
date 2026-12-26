# Desarrollo en curso

Rama develop desde a89cf0e. La comprobación inicial dio 73 pruebas backend, 54 web y una móvil. El cambio 6b6f7c5 introdujo la migración 005, separación administrativa y recuperación transaccional. Angular incorporó permisos y avisos en 77ad2e6, Flutter amplió la navegación en 3686ee0 y 6a2006d incorporó Swagger. Los scripts y el flujo de integración se encuentran en 4c90f41.

Al 24 de diciembre de 2026 se verificaron el flujo combinado y un ingreso desde el APK nuevo en Android 37. Dos compilaciones simultáneas compitieron por recursos de Gradle. Una falló al copiar una fuente y la otra produjo el APK instalado de 175710502 bytes a las 10:51:39 locales. Usar una sola compilación por directorio.

Hay base funcional para iniciar el análisis de seguridad con datos ficticios. Quedan pendientes la validación externa, la cobertura completa de interfaces y las mediciones operacionales. Consultar [requisitos](ESTADO_REQUISITOS.md) y [pruebas](RESULTADOS_PRUEBAS.md). Sin línea base académica ni despliegue.

## Segunda verificación del 24 de diciembre

f84ae10 corrige la carga en registro y recuperación y conserva el acceso al saldo ante fallos auxiliares. f4235e7 añade integración de interfaces, sondeos y carga. El APK normal vigente es 1.1.1+3. El recorrido de veinte pasos en Edge y Android terminó correctamente tras la corrección. También se verificaron Chrome y Edge a 390 px, pérdida de red y Frankfurter. Quedan fuera del alcance demostrado los proveedores con credenciales, hardware físico, la evaluación con usuarios y la disponibilidad prolongada. La fase 1 permanece sin iniciar.
