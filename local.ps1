param(
 [ValidateSet('instalar','configurar','migrar','api','web','local','movil','pruebas','apk')]
 [string]$Accion='local',
 [string]$ApiUrl='http://127.0.0.1:3001/api'
)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
function Invoke-Checked {
  param([string]$Program,[string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Falló $Program $Arguments" }
}
function Invoke-Mobile {
  param([string[]]$Arguments)
  Push-Location mobile
  try { Invoke-Checked flutter.bat $Arguments } finally { Pop-Location }
}
function Initialize-Settings {
  if (!(Test-Path backend/.env)) { Invoke-Checked node @('backend/scripts/configure.cjs') }
}
switch ($Accion) {
 'instalar' {
  foreach ($folder in 'frontend','backend') { Invoke-Checked npm.cmd @('--prefix',$folder,'ci') }
  Invoke-Mobile @('pub','get')
  Initialize-Settings
 }
 'configurar' { Initialize-Settings }
 'migrar' { Initialize-Settings; Invoke-Checked npm.cmd @('--prefix','backend','run','db:init') }
 'api' { Initialize-Settings; Invoke-Checked npm.cmd @('--prefix','backend','start') }
 'web' { Invoke-Checked npm.cmd @('--prefix','frontend','start') }
 'local' {
  foreach ($folder in 'frontend','backend') {
   if (!(Test-Path "$folder/node_modules")) { Invoke-Checked npm.cmd @('--prefix',$folder,'ci') }
  }
  Initialize-Settings
  Invoke-Checked npm.cmd @('--prefix','frontend','run','build')
  Invoke-Checked npm.cmd @('--prefix','backend','start','--','--open')
 }
 'movil' {
  if ($ApiUrl -eq 'http://127.0.0.1:3001/api') {
   $adb=Join-Path $env:LOCALAPPDATA 'Android/Sdk/platform-tools/adb.exe'
   if (!(Test-Path $adb)) { $adb='adb.exe' }
   Invoke-Checked $adb @('reverse','tcp:3001','tcp:3001')
  } elseif ($ApiUrl -notmatch '^https://') { throw 'Usa HTTPS fuera de loopback.' }
  Invoke-Mobile @('run',"--dart-define=API_URL=$ApiUrl")
 }
 'pruebas' {
  Invoke-Checked npm.cmd @('--prefix','backend','test')
  Invoke-Checked npm.cmd @('--prefix','frontend','test','--','--watch=false','--browsers=ChromeHeadless')
  Invoke-Mobile @('analyze')
  Invoke-Mobile @('test')
  Invoke-Checked node @('tests/mobile-api.cjs')
 }
 'apk' { Invoke-Mobile @('build','apk','--debug',"--dart-define=API_URL=$ApiUrl") }
}
