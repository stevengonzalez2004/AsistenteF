# Android de desarrollo

Usa Flutter 3.44.4, Dart 3.12.2, JDK 21 y Android SDK. Tras la [instalación](INSTALACION.md) ejecuta desde la raíz, en serie para evitar conflictos de archivos de Flutter.

```powershell
Push-Location mobile
flutter analyze
flutter test
Pop-Location
node tests/mobile-api.cjs
.\local.ps1 apk
$adb="$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb devices
& $adb reverse tcp:3001 tcp:3001
& $adb install -r mobile/build/app/outputs/flutter-apk/app-debug.apk
```

Con un único emulador activo y el servidor local en marcha abre la aplicación, inicia sesión con la cuenta web y actualiza Carteras. Registra un ingreso y comprueba el saldo en la web. Restablece el túnel tras cada desconexión USB. Para otro servidor usa `.\local.ps1 apk -ApiUrl https://tu-dominio/api`. El APK 1.1.1+3 está firmado para depuración y se excluye del repositorio. Para distribución se requiere firma propia y servidor HTTPS.

Último APK local evaluado el 24 de diciembre de 2026 a las 11:30:25, 155869691 bytes, SHA-256 `4AF394AC19E4B99D1BA9CEC8850D21F25FD8AFCF272264585679EE6C54B74A9F`. Identifica ese binario local. Una compilación en otro equipo puede tener otra firma.
