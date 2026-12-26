import os,subprocess,secrets
from playwright.sync_api import sync_playwright
from pathlib import Path
import time,urllib.request,socket
with socket.socket() as sock:sock.bind(('127.0.0.1',39764))
os.chdir(Path(__file__).resolve().parents[1])
Path('tests/local').mkdir(exist_ok=True)
server=subprocess.Popen(['node','index.js'],cwd='backend',env=dict(os.environ,PORT='39764',HOST='127.0.0.1',DB_ENGINE='pglite',PGLITE_DATA_DIR='memory://',JWT_SECRET=secrets.token_hex(48),REFRESH_JWT_SECRET=secrets.token_hex(48),AI_PROVIDER='disabled',FX_PROVIDER='off',APP_MODE='test',SMTP_ENABLED='false',GOOGLE_ENABLED='false'))
import atexit
atexit.register(server.terminate)
base='http://127.0.0.1:39764'
for _ in range(90):
 if server.poll() is not None: raise RuntimeError("Servidor detenido")
 try:
  with urllib.request.urlopen(base+'/api/health',timeout=2):break
 except OSError: time.sleep(1)
else:raise RuntimeError('Servidor de prueba no disponible')
pw='T9!z'+secrets.token_hex(9)
device=os.getenv('ANDROID_TEST')
channel=os.getenv('WEB_TEST','chrome')
width=int(os.getenv('WIDTH_TEST','1350'))
if device:
 from http.server import BaseHTTPRequestHandler,HTTPServer
 from queue import Queue,Empty
 from threading import Thread
 events,release=Queue(),Queue()
 class Bridge(BaseHTTPRequestHandler):
  def do_GET(self):
   events.put(self.path[1:])
   release.get(timeout=180)
   self.send_response(200)
   self.end_headers()
   self.wfile.write(pw.encode() if self.path=='/start' else b'ok')
 bridge=HTTPServer(('127.0.0.1',39765),Bridge)
 Thread(target=bridge.serve_forever,daemon=True).start()
 if not device.startswith('emulator-'):raise ValueError('Usa un emulador de prueba aislado')
 adb=[os.path.join(os.environ['LOCALAPPDATA'],'Android/Sdk/platform-tools/adb.exe'),'-s',device]
 for port in ['39764','39765']:
  subprocess.run(adb+['reverse','tcp:'+port,'tcp:'+port],check=True)
 d=subprocess.Popen(['flutter.bat','test','--no-pub','-d',device,'--dart-define=API_URL='+base+'/api','integration_test/cross_test.dart'],cwd='mobile',stdout=open('tests/local/device.log','w'),stderr=subprocess.STDOUT)
 def step(n):
  if n!='start':release.put(True)
  for _ in range(600):
   try:
    got=events.get(timeout=1)
    assert got==str(n),(got,n)
    print('Android',got,flush=True)
    return
   except Empty:
    if d.poll() is not None:raise RuntimeError('Revisar device.log')
  raise TimeoutError(n)
 step('start')
else:
 d=subprocess.Popen(['dart.bat','run','-DAPI_URL='+base+'/api','tool/cross.dart'],cwd='mobile',env=dict(os.environ,TEST_PASS=pw),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
 def step(n):
  d.stdin.write(str(n)+'\n');d.stdin.flush()
  res=d.stdout.readline().strip()
  print('Dart',res,flush=True)
  assert res in ['OK '+str(n),'INVITE']
with sync_playwright() as driver:
 b=driver.chromium.launch(channel=channel)
 p=b.new_page(viewport={'width':width,'height':850})
 p.on('dialog',lambda d:d.accept())
 p.set_default_timeout(45000)
 def visit(route):
  p.goto(base+'/'+route,wait_until='domcontentloaded');p.wait_for_timeout(1400)
  assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'),route
 def btn(name):p.get_by_role('button',name=name,exact=True).first.click()
 def submit():
  p.locator('form.form-grid button[type=submit]').first.click()
  p.wait_for_timeout(1200)
 def screenshot(name):p.screenshot(path='tests/local/'+channel+str(width)+name+'.png')
 try:
  visit('login');btn('Crear una cuenta')
  for k,v in [('name','Iris Demo'),('email','iris@example.test'),('password',pw),('confirm',pw)]:p.fill('#register-'+k,v)
  btn('Crear cuenta');p.locator('#login-email').wait_for()
  p.fill('#login-password',pw);btn('Entrar');p.wait_for_url('**/panel')
  print('Angular 1');step(2)
  visit('carteras');p.locator('.heading-actions').get_by_text('Nueva cartera').first.click()
  p.fill('#entry-first','Banco');p.fill('input[name=monto]','100');submit()
  print('Angular 3');step(4);step(5)
  visit('carteras');p.get_by_text('Ingreso prueba').first.wait_for();print('Angular 6')
  p.locator('.heading-actions').get_by_text('Nuevo movimiento').first.click()
  p.fill('[formcontrolname=descripcion]','Gasto prueba');p.select_option('[formcontrolname=cuenta]','Banco');p.fill('[formcontrolname=monto]','10')
  p.locator('app-movement-journal form button[type=submit]').click();p.wait_for_timeout(900)
  print('Angular 7');step(8);step(9);visit('carteras')
  print('Angular 10',p.locator('.wallet-amount').all_inner_texts());screenshot('Carteras')
  assert [s.split()[-1] for s in p.locator('.wallet-amount').all_inner_texts()]==['25,00','125,00']
  visit('presupuestos');p.locator('.heading-actions').get_by_text('Nuevo presupuesto').first.click()
  p.select_option('[name=categoria]','general');p.fill('input[name=monto]','80');submit()
  print('Angular 11');step(12);step(13)
  visit('metas');btn('Aportar');p.select_option('select[name=cuenta]',index=2);p.fill('input[name=monto]','20');submit()
  print('Angular 14');step(15)
  visit('grupos');p.locator('.heading-actions').get_by_text('Nuevo grupo').first.click();p.fill('#entry-first','Hogar');submit()
  print('Angular 16');step(18)
  if device:
   p.evaluate('localStorage.clear()');visit('login');p.fill('#login-email','iris@example.test');p.fill('#login-password',pw);btn('Entrar');p.wait_for_url('**/panel');visit('grupos')
  btn('Abrir grupo');p.fill('input[name=email]','ben@example.test');btn('Invitar con lectura');p.wait_for_timeout(1200)
  print('Angular 17');step('accept')
  visit('grupos');btn('Abrir grupo');btn('Permitir escritura');p.wait_for_timeout(1200)
  p.get_by_placeholder('Nombre del recurso').fill('Común');p.get_by_role('button',name='Crear',exact=True).click();p.get_by_text('CARTERA · Común',exact=False).first.wait_for()
  step(19);visit('grupos');btn('Abrir grupo');p.get_by_text('Ben Demo',exact=False).first.wait_for();screenshot('Espacio');btn('Revocar');p.wait_for_timeout(1400);step(20)
  visit('panel');screenshot('Panel');p.set_viewport_size({'width':390,'height':844});p.wait_for_timeout(700);screenshot('Movil')
 except Exception:
  screenshot('issue24');print(p.locator('body').inner_text()[-540:]);raise
 finally:
  b.close()
  if device:
   release.put(True)
   bridge.shutdown()
   bridge.server_close()
  else:d.stdin.close()
 if d.wait(timeout=100): raise RuntimeError('Cliente móvil falló')
