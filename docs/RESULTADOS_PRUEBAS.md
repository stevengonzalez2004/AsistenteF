# Ejecuciones técnicas

Windows 11, cuentas ficticias, sin servicios externos. El directorio tests/local conserva las salidas privadas en el equipo. Para repetir usa [instalación](INSTALACION.md) y [Android](COMPILACION_MOVIL.md). Los hashes identifican el código de aplicación. El lanzador integrado en 4c90f41 añade arranque aislado al recorrido X.

|Caso y requisito|Fecha y código|Ambiente y entrada|Esperado|Observado y estado|Referencia local|
|---|---|---|---|---|---|
P · RF-02/03/04/06/10/12/13/14 |21 dic 2026 · 6b6f7c5|PostgreSQL 17 aislado, usuarios y carteras de plataforma|Separar administración y finanzas, revocar acceso, revertir fallo y deduplicar|4/4 correctas|pg.log, backend/tests/platform.test.cjs
B · RF-01 a 06, 08 a 14, RNF-01/02/03/12|24 dic 2026 · 6a2006d|Node y PGlite, reparto de 10,01 y seis solicitudes iguales tras fallo inyectado|Conservar los centavos, cero efectos parciales y una transferencia|78/78 correctas, incluido contrato Swagger|final-back.log
W · RF-08/11/12, RNF-08/10|24 dic 2026 · 6a2006d|Angular, fixtures de componentes, Chrome y Edge 159 sin interfaz|Compilar y aprobar las mismas 54 pruebas|Compiló, 54/54 por navegador. Advertencia de cierre del navegador tras el resultado|final-web.log, final-chrome.log, final-edge.log
F · RF-01/08/09, RNF-12|24 dic 2026 · 1.1.0+2|Flutter 3.44.4, monto inválido y pérdida de respuesta simulada|Impedir envío inválido y consultar sin duplicar al reiniciar|Análisis limpio y 2/2 correctas. Otro intento simultáneo chocó al copiar NativeAssetsManifest. Ejecutar en serie|check24.log, widget24.log, final-widget.log
D · RF-01/04/06|21 dic 2026 · 1.1.0+2|Dart y API en memoria, dos carteras y meta|77,50 y 17,50, meta 10 y sesión revocada|Coincide, correcta|integration2.log, tests/mobile-api.cjs
X · RF-01/02/04/05/06/11/13, RNF-02/07|24 dic 2026 · 6a2006d|Chrome y cliente Dart contra Express en memoria, Iris y Ben|Banco 100 + 60 − 10 − 25, Efectivo 25, presupuesto 80, meta 20 de 100, revocar tras ingreso común de 30|125 y 25 USD, presupuesto y aporte visibles, acceso retirado. Correcta en el alcance descrito|cross2.log, carteras.png, panel.png, Movil.png y Espacio.png
A · RF-01/04/08, RNF-07/09 |24 dic 2026 · 1.1.0+2|Android API 37, 720×1560, cuenta ficticia a cero|Instalar, ingresar 60 en Efectivo con teclado visible y confirmar|Correcta. Panel 60 USD, evento de ingreso en servidor. Se recuperó el emulador tras una pausa de System UI|[Teclado](evidencias/teclado.png), [saldo](evidencias/saldo.png), temp24.log, apk24.log

## Alcance del recorrido X

Con la web compilada, Chrome instalado y el puerto 39764 libre, ejecuta `python -m pip install playwright` y `python tests/cross.py` en Windows. Pasos 1–10 de registro a transferencia, 11–15 de presupuesto a aporte y 16–20 de creación del espacio a revocación. Se preparó la cartera común mediante API. Dart ejecutó las operaciones móviles usando el cliente de Flutter. La captura Movil.png corresponde a la web estrecha. El ensayo X2 posterior cubre los veinte pasos mediante ambas interfaces.

## Carga y recuperación del servicio de transferencias

L1 · RF-06, RNF-04/05/06/12. Windows, Node 24.14.1, PGlite en memoria, servicio de fa9989d, 24 de diciembre de 2026. Ejecutar `node backend/scripts/transfer-check.cjs`. Se usaron dos carteras de 500 y 0 USD. Cada ciclo envía diez lotes de cuatro transferencias simultáneas de 1 USD. A continuación se fuerza una excepción entre escritura y confirmación, se comprueba la reversión y se reintenta una vez. No incluye red, autenticación ni renderizado.

| Indicador | Cálculo y umbral de laboratorio | Observado |
|---|---|---|
Latencia p95 | Muestra 190 de 200 ordenadas, máximo 500 ms | 471,70 ms, cumple
Recuperación máxima | Desde inyección hasta verificar saldos, máximo 2 s | 294,70 ms, cumple
Integridad | 200 normales y 5 reintentos, sin efecto parcial | 295 y 205 USD, cumple
Tiempo activo relativo | Σ activo / Σ ciclo × 100, objetivo experimental 99 % | 94,95 %, inferior al objetivo

| Ciclo | Trabajo hasta inyección (ms) | Verificación y recuperación (ms) |
|---|---:|---:|
|1|5342.597|221.257|
|2|4086.422|294.698|
|3|4055.904|212.200|
|4|4404.918|217.014|
|5|4204.071|230.471|

En estos cinco ciclos artificiales el tiempo medio de trabajo hasta la inyección fue 4418,78 ms, el MTTR del escenario fue 235,13 ms y el ciclo medio sumó 4653,91 ms. La frecuencia se impuso cada 40 operaciones. Estos datos no estiman el MTTF, MTBF o disponibilidad reales. La recuperación incluye las lecturas de comprobación y el servicio pudo atender otras solicitudes. Para aceptar el objetivo se necesita una ventana operativa independiente con sondeos y fallos observados. Registro local en tests/local/metrics.log.

## Sondeo de Express

S1 · RNF-04. Windows y Node 24.14.1, backend fa9989d, 24 de diciembre de 2026. Durante la ejecución de tests/cross.py en el puerto local 39764 se ejecutó `python tests/availability.py` en otra terminal. Se esperaban al menos 99 % de respuestas HTTP 200 con estado UP en un segundo o menos. Se obtuvieron 120/120 (100 %) en dos minutos, sin datos personales. Registro local en tests/local/probe.log. Solo demuestra respuesta del proceso de Express en la ventana observada. Para estimar la disponibilidad financiera falta observar éxito y latencia de operaciones con persistencia durante una ventana representativa.

## Validación posterior de interfaces y proveedores

24 de diciembre de 2026, Windows, Angular y Express de fa9989d, código Flutter de f84ae10, pruebas f4235e7. Los nombres de registros corresponden a tests/local. El primer ensayo Android se detuvo al esperar el fin del indicador de carga durante el registro. Se corrigió en f84ae10. No se cuenta ese intento como aprobado.

| ID y requisitos | Ambiente y datos | Resultado esperado | Obtenido y evidencia |
|---|---|---|---|
X2 · RF-01/02/04/05/06/08/11/13, RNF-07/08/09 | Edge 1350×850 y Flutter en emulador Android API 37. Mismos valores y cuentas de X | Ejecutar los 20 pasos desde las interfaces, crear también la cartera común desde Angular y perder acceso en Android | Aprobado. Banco 125, Efectivo 25, presupuesto 80, aporte 20 y operación compartida 30 USD. Android dejó de mostrar Hogar al actualizar. second.log y device.log. [Espacio antes de revocar](evidencias/msedge1350Espacio.png)
W2 · RF-04/08, RNF-08 | Chrome 1350×850 y 390×850, Edge 390×850 con Dart | Mismos resultados de X2 sin desplazamiento horizontal de página al visitar cada ruta | Tres recorridos correctos. chrome-wide.log, chrome-390.log y msedge-390.log. [Saldos en Chrome](evidencias/chrome1350Carteras.png), [panel estrecho en Edge](evidencias/msedge390Movil.png)
F2 · RF-01/08/09, RNF-12 | Flutter 3.44.4. Formularios vacíos, asistente inaccesible, monto inválido, respuesta perdida y referencia malformada | Sin carga al editar, saldo disponible, rechazo de monto y recuperación sin duplicar | 4/4 y análisis limpio. widget4.log y an4.log
A2 · RF-01/04/09, RNF-09/12 | APK normal 1.1.1+3, API 37, cuenta de prueba en cero | Mostrar aviso al retirar túnel ADB, reconectar y contabilizar 75 USD una vez | Correcto. [Sin conexión](evidencias/sinred.png), [saldo recuperado](evidencias/recuperado.png), phone-server.log y normal.log
FX1 · RF-14 | Frankfurter en vivo, USD a EUR y MXN, PGlite en memoria | Almacenar dos cotizaciones con fecha válida y recuperar ambos pares | Correcto. Dos registros del 24/12/2026, vigentes en la ejecución. fx-live.log. Repetir con `node backend/scripts/check-fx.cjs`

### Repetición de X2 y W2

Con dependencias instaladas, web compilada, Python con Playwright y puertos 39764 y 39765 libres, usa un emulador de pruebas desechable con el identificador indicado por adb devices. Flutter test instala una aplicación de prueba. Después vuelve a compilar el APK normal como indica [compilación](COMPILACION_MOVIL.md). Ejecuta cada proceso en serie.

```powershell
$env:ANDROID_TEST='emulator-5580'
$env:WEB_TEST='msedge'
$env:WIDTH_TEST='1350'
python tests/cross.py
Remove-Item Env:ANDROID_TEST
$env:WIDTH_TEST='390'
python tests/cross.py
$env:WEB_TEST='chrome'
python tests/cross.py
$env:WIDTH_TEST='1350'
python tests/cross.py
```

Para A2 conecta el emulador al servidor local, inicia sesión, ejecuta `adb reverse --remove tcp:3001` y pulsa Actualizar. Restituye el túnel con `adb reverse tcp:3001 tcp:3001`, actualiza e ingresa el importe. En el ensayo aislado se usó 39764 como puerto del host.
