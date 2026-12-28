import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { Login } from './login';
import { Perfil } from '../perfil/perfil';
import { AuthService } from '../../core/auth.service';
import { ApiService } from '../../core/api.service';
import { SnackbarService } from '../../core/snackbar.service';
import { authInterceptor } from '../../core/auth.interceptor';
import { buildQrSvgModel } from '../../core/qr-svg';
import { environment } from '../../../environments/environment';

const TOKEN_KEY = 'asistente_financiero_token';
const REFRESH_KEY = 'asistente_financiero_refresh_token';
const USER_KEY = 'asistente_financiero_usuario';

function makeFakeJwt(): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = btoa(JSON.stringify({ iat: now, exp: now + 3600 }));
  return `${header}.${payload}.sig`;
}

describe('MFA en Login y AuthService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('entra en modo mfa sin guardar token y completa la sesión con verify-login', async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const router = TestBed.inject(Router);
    const auth = TestBed.inject(AuthService);
    const navSpy = spyOn(router, 'navigateByUrl').and.resolveTo(true);

    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();

    // Silencia la carga de configuración de Google Sign-In
    const googleReq = httpMock.match(`${environment.apiBaseUrl}/auth/google/config`);
    googleReq.forEach((r) => r.flush({ enabled: false, clientId: null }));

    const component = fixture.componentInstance;
    component.form.setValue({ correo: 'manuel@local.test', password: 'PasswordSeguro1!' });
    component.ingresar();

    const loginReq = httpMock.expectOne(`${environment.apiBaseUrl}/auth/login`);
    expect(loginReq.request.method).toBe('POST');
    loginReq.flush({
      mfa_required: true,
      mfa_token: 'mfa-temp-token-123',
      message: 'Ingresa tu código 2FA',
      usuario: { id: 10, correo: 'manuel@local.test', rol: 'USUARIO' },
    });

    fixture.detectChanges();
    expect(component.modo()).toBe('mfa');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
    expect(auth.usuario()).toBeNull();
    expect(navSpy).not.toHaveBeenCalled();

    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Verificación en dos pasos');

    component.mfaForm.setValue({ code: '123456' });
    component.verificarMfa();

    const fakeJwt = makeFakeJwt();
    const verifyReq = httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/verify-login`);
    expect(verifyReq.request.method).toBe('POST');
    expect(verifyReq.request.body).toEqual({ mfa_token: 'mfa-temp-token-123', code: '123456' });
    verifyReq.flush({
      message: 'Login exitoso',
      token: fakeJwt,
      refreshToken: 'refresh-xyz',
      usuario: { id: 10, nombre: 'Manuel', correo: 'manuel@local.test', rol: 'USUARIO', mfa_enabled: true },
    });

    expect(localStorage.getItem(TOKEN_KEY)).toBe(fakeJwt);
    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-xyz');
    expect(auth.usuario()?.correo).toBe('manuel@local.test');
    expect(auth.mfaEnabled()).toBeTrue();
    expect(navSpy).toHaveBeenCalledWith('/panel');

    auth.logout(true);
    httpMock.verify();
  });

  it('muestra error claro en 401 durante verify-login y permite volver al login', async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();

    httpMock.match(`${environment.apiBaseUrl}/auth/google/config`).forEach((r) => r.flush({ enabled: false, clientId: null }));

    const component = fixture.componentInstance;
    component.form.setValue({ correo: 'manuel@local.test', password: 'PasswordSeguro1!' });
    component.ingresar();
    httpMock.expectOne(`${environment.apiBaseUrl}/auth/login`).flush({
      mfa_required: true,
      mfa_token: 'mfa-temp-token-456',
      usuario: { id: 10, correo: 'manuel@local.test', rol: 'USUARIO' },
    });

    component.mfaForm.setValue({ code: 'ABCD-1234' });
    component.verificarMfa();
    httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/verify-login`).flush(
      { message: 'Código TOTP o de respaldo inválido.' },
      { status: 401, statusText: 'Unauthorized' },
    );

    fixture.detectChanges();
    expect(component.modo()).toBe('mfa');
    expect(component.error()).toContain('inválido');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();

    component.mostrarLogin();
    fixture.detectChanges();
    httpMock.match(`${environment.apiBaseUrl}/auth/google/config`).forEach((r) => r.flush({ enabled: false, clientId: null }));
    expect(component.modo()).toBe('login');
    expect(component.error()).toBe('');
    httpMock.verify();
  });

  it('ApiService envía Authorization Bearer explícito en endpoints MFA sin que el interceptor cierre sesión en 401', () => {
    localStorage.setItem(TOKEN_KEY, 'jwt-activo-mfa');
    const authMock = { getToken: () => 'jwt-activo-mfa', logout: jasmine.createSpy('logout') };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: authMock },
      ],
    });

    const api = TestBed.inject(ApiService);
    const httpMock = TestBed.inject(HttpTestingController);

    api.iniciarSetupMfa().subscribe();
    const setupReq = httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/setup`);
    expect(setupReq.request.headers.get('Authorization')).toBe('Bearer jwt-activo-mfa');
    setupReq.flush({ success: true, secret_base32: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/App:u', issuer: 'App' });

    api.confirmarSetupMfa('123456').subscribe({ error: () => {} });
    const verifyReq = httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/verify-setup`);
    expect(verifyReq.request.headers.get('Authorization')).toBe('Bearer jwt-activo-mfa');
    verifyReq.flush({ message: 'Código inválido' }, { status: 401, statusText: 'Unauthorized' });
    expect(authMock.logout).not.toHaveBeenCalled();

    api.desactivarMfa('MiPassword1!', '123456').subscribe();
    const disableReq = httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/disable`);
    expect(disableReq.request.headers.get('Authorization')).toBe('Bearer jwt-activo-mfa');
    expect(disableReq.request.body).toEqual({ password: 'MiPassword1!', code: '123456' });
    disableReq.flush({ success: true, mfa_enabled: false, message: 'MFA desactivado' });

    httpMock.verify();
  });
});

describe('MFA en Perfil', () => {
  it('permite iniciar setup MFA, confirmar mostrando recovery codes y desactivar MFA', async () => {
    const recoveryCodes = [
      'AAAA-1111', 'BBBB-2222', 'CCCC-3333', 'DDDD-4444',
      'EEEE-5555', 'FFFF-6666', 'GGGG-7777', 'HHHH-8888',
    ];
    const api = jasmine.createSpyObj<ApiService>('ApiService', [
      'obtenerMiPerfil',
      'iniciarSetupMfa',
      'confirmarSetupMfa',
      'desactivarMfa',
    ]);
    api.obtenerMiPerfil.and.returnValue(of({
      id: 10,
      nombre: 'Manuel',
      correo: 'manuel@local.test',
      rol: 'USUARIO',
      tieneGoogle: false,
      tienePassword: true,
      mfa_enabled: false,
    }));
    api.iniciarSetupMfa.and.returnValue(of({
      success: true,
      secret_base32: 'JBSWY3DPEHPK3PXP',
      otpauth_uri: 'otpauth://totp/Asistente:manuel%40local.test?secret=JBSWY3DPEHPK3PXP&issuer=Asistente',
      issuer: 'Asistente',
    }));
    api.confirmarSetupMfa.and.returnValue(of({
      success: true,
      mfa_enabled: true,
      recovery_codes: recoveryCodes,
    }));
    api.desactivarMfa.and.returnValue(of({
      success: true,
      mfa_enabled: false,
      message: 'MFA desactivado.',
    }));

    const usuarioSignal = signal({ id: 10, nombre: 'Manuel', correo: 'manuel@local.test', rol: 'USUARIO', mfa_enabled: false });
    const snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['exito', 'error']);

    await TestBed.configureTestingModule({
      imports: [Perfil],
      providers: [
        { provide: ApiService, useValue: api },
        {
          provide: AuthService,
          useValue: {
            usuario: usuarioSignal,
            isAuditor: () => false,
            isAdmin: () => false,
            actualizarUsuarioLocal: (datos: Record<string, unknown>) => {
              usuarioSignal.update((u) => ({ ...u, ...datos }));
            },
          },
        },
        { provide: SnackbarService, useValue: snackbar },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Perfil);
    fixture.detectChanges();

    // Verifica que ngOnInit solo llama a obtenerMiPerfil
    expect(api.obtenerMiPerfil).toHaveBeenCalledTimes(1);
    expect(api.iniciarSetupMfa).not.toHaveBeenCalled();

    const component = fixture.componentInstance;
    component.cambiarTab('seguridad');
    fixture.detectChanges();

    let html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Verificación en dos pasos (MFA)');
    expect(html).toContain('Desactivada');
    expect(html).toContain('Activar verificación en dos pasos (MFA)');

    component.iniciarSetupMfa();
    fixture.detectChanges();
    html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(api.iniciarSetupMfa).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('svg.mfa-qr-svg')).not.toBeNull();
    expect(html).toContain('JBSWY3DPEHPK3PXP');
    expect(html).toContain('otpauth://totp/Asistente');

    component.mfaVerifyForm.setValue({ code: '654321' });
    component.confirmarSetupMfa();
    fixture.detectChanges();
    html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(api.confirmarSetupMfa).toHaveBeenCalledWith('654321');
    expect(component.mfaEnabled).toBeTrue();
    expect(usuarioSignal().mfa_enabled).toBeTrue();
    expect(html).toContain('Activada');
    expect(html).toContain('Guarda tus códigos de respaldo');
    for (const code of recoveryCodes) {
      expect(html).toContain(code);
    }

    // Error 401 al desactivar no borra el estado MFA activo
    api.desactivarMfa.and.returnValue(throwError(() => ({ status: 401, error: { message: 'Contraseña incorrecta.' } })));
    component.mfaDisableForm.setValue({ password: 'mala', code: '123456' });
    component.desactivarMfa();
    fixture.detectChanges();
    expect(component.mfaEnabled).toBeTrue();
    expect(component.mfaError()).toContain('Contraseña incorrecta.');

    // Desactivación exitosa
    api.desactivarMfa.and.returnValue(of({ success: true, mfa_enabled: false, message: 'MFA desactivado.' }));
    component.mfaDisableForm.setValue({ password: 'PasswordSeguro1!', code: 'AAAA-1111' });
    component.desactivarMfa();
    fixture.detectChanges();
    expect(api.desactivarMfa).toHaveBeenCalledWith('PasswordSeguro1!', 'AAAA-1111');
    expect(component.mfaEnabled).toBeFalse();
    expect(usuarioSignal().mfa_enabled).toBeFalse();
    expect(component.mfaRecoveryCodes().length).toBe(0);
    expect(localStorage.getItem(USER_KEY)).toBeNull();
  });

  it('renderiza código QR SVG 100% local y válido según ISO/IEC 18004 sin peticiones externas', async () => {
    const otpauthUri = 'otpauth://totp/AsistenteFinanciero:usuario%40utmachala.edu.ec?secret=JBSWY3DPEHPK3PXP&issuer=AsistenteFinanciero&algorithm=SHA1&digits=6&period=30';
    const fetchSpy = spyOn(window, 'fetch');

    await TestBed.configureTestingModule({
      imports: [Perfil],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            usuario: signal({ id: 10, nombre: 'Manuel', correo: 'usuario@utmachala.edu.ec', rol: 'USUARIO', mfa_enabled: false }),
            isAuditor: () => false,
            isAdmin: () => false,
            actualizarUsuarioLocal: () => {},
          },
        },
        {
          provide: SnackbarService,
          useValue: jasmine.createSpyObj<SnackbarService>('SnackbarService', ['exito', 'error']),
        },
      ],
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Perfil);
    fixture.detectChanges();

    httpMock.expectOne((req) => req.url.startsWith(`${environment.apiBaseUrl}/usuarios/me/perfil`)).flush({
      id: 10,
      nombre: 'Manuel',
      correo: 'usuario@utmachala.edu.ec',
      rol: 'USUARIO',
      tieneGoogle: false,
      tienePassword: true,
      mfa_enabled: false,
    });

    const component = fixture.componentInstance;
    component.cambiarTab('seguridad');
    component.iniciarSetupMfa();

    httpMock.expectOne(`${environment.apiBaseUrl}/auth/mfa/setup`).flush({
      success: true,
      secret_base32: 'JBSWY3DPEHPK3PXP',
      otpauth_uri: otpauthUri,
      issuer: 'AsistenteFinanciero',
    });

    fixture.detectChanges();

    const setupBox = fixture.nativeElement.querySelector('.mfa-setup-box') as HTMLElement;
    expect(setupBox).not.toBeNull();
    const qrSvg = setupBox.querySelector('svg.mfa-qr-svg') as SVGElement;
    expect(qrSvg).not.toBeNull();
    const bgRect = qrSvg.querySelector('rect');
    const pathEl = qrSvg.querySelector('path');
    expect(bgRect?.getAttribute('fill')).toBe('#ffffff');
    expect(pathEl?.getAttribute('d')).toMatch(/^M\d+,\d+h1v1h-1z/);

    // QR debe aparecer antes de la clave Base32 y URI otpauth
    const secretRow = setupBox.querySelector('.mfa-secret-row') as HTMLElement;
    expect(Boolean(qrSvg.compareDocumentPosition(secretRow) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTrue();

    // Controles manuales conservados
    const text = setupBox.textContent || '';
    expect(text).toContain('Copiar clave');
    expect(text).toContain('Copiar URI');
    expect(text).toContain('Abrir en aplicación autenticadora');
    expect(setupBox.querySelector('a.mfa-otpauth-link')).not.toBeNull();

    // Cero imágenes ni peticiones externas
    expect(setupBox.querySelector('img')).toBeNull();
    expect(setupBox.innerHTML).not.toMatch(/https?:\/\//i);
    expect(fetchSpy).not.toHaveBeenCalled();
    httpMock.verify();

    // Verificación ISO/IEC 18004 inversa del modelo QR (BCH formato, desenmascarado, síndromes RS y bytes exactos)
    for (const sample of [
      otpauthUri,
      'otpauth://totp/App:a%40b.co?secret=MFRGGZDFMZTWQ2LK&issuer=App',
      'otpauth://totp/Sistema%20Financiero%20Institucional:usuario.extenso.con.dominio%40utmachala.edu.ec?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Sistema%20Financiero%20Institucional&algorithm=SHA1&digits=6&period=30',
    ]) {
      expect(decodeQrByteModeEccL(buildQrSvgModel(sample))).toBe(sample);
    }
  });
});

function decodeQrByteModeEccL(qr: ReturnType<typeof buildQrSvgModel>): string {
  const { modules, size, version } = qr;
  const ecPerBlockTable = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22];
  const numBlocksTable = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6];

  const readFormat = (coords: [number, number][]): number => {
    let val = 0;
    for (let i = 0; i < 15; i++) {
      const [y, x] = coords[i];
      if (modules[y][x]) val |= (1 << i);
    }
    return val;
  };
  const copy1Coords: [number, number][] = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
    [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  ];
  const copy2Coords: [number, number][] = [
    [8, size - 1], [8, size - 2], [8, size - 3], [8, size - 4],
    [8, size - 5], [8, size - 6], [8, size - 7], [8, size - 8],
    [size - 7, 8], [size - 6, 8], [size - 5, 8], [size - 4, 8],
    [size - 3, 8], [size - 2, 8], [size - 1, 8],
  ];
  const fmt1 = readFormat(copy1Coords);
  const fmt2 = readFormat(copy2Coords);
  expect(fmt1).toBe(fmt2);

  const unmaskedFmt = fmt1 ^ 0x5412;
  let bchRem = unmaskedFmt >>> 10;
  for (let i = 0; i < 10; i++) bchRem = (bchRem << 1) ^ ((bchRem >>> 9) * 0x537);
  expect((unmaskedFmt & 0x3ff)).toBe(bchRem);

  const dataFmt = unmaskedFmt >>> 10;
  expect(dataFmt >>> 3).toBe(0b01); // Nivel ECC L
  const mask = dataFmt & 0x07;

  // Mapa de módulos funcionales para lectura exacta en zigzag
  const isFunc = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const markFunc = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < size && y < size) isFunc[y][x] = true;
  };
  for (let i = 0; i < size; i++) { markFunc(6, i); markFunc(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) markFunc(cx + dx, cy + dy);
  }
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    const step = Math.floor((version * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
    const alignPos = [6];
    for (let pos = version * 4 + 10; alignPos.length < numAlign; pos -= step) alignPos.splice(1, 0, pos);
    for (let i = 0; i < alignPos.length; i++) {
      for (let j = 0; j < alignPos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === alignPos.length - 1) || (i === alignPos.length - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) markFunc(alignPos[i] + dx, alignPos[j] + dy);
      }
    }
  }
  for (const [y, x] of copy1Coords) markFunc(x, y);
  for (const [y, x] of copy2Coords) markFunc(x, y);
  markFunc(8, size - 8);
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      markFunc(a, b);
      markFunc(b, a);
    }
  }

  const maskFn = (m: number, x: number, y: number): boolean => {
    switch (m) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  };

  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y][x]) {
          const dark = modules[y][x] !== maskFn(mask, x, y);
          bits.push(dark ? 1 : 0);
        }
      }
    }
  }

  const rawCodewords = Math.floor(bits.length / 8);
  const allCodewords: number[] = [];
  for (let i = 0; i < rawCodewords; i++) {
    let cw = 0;
    for (let b = 0; b < 8; b++) cw = (cw << 1) | bits[i * 8 + b];
    allCodewords.push(cw);
  }

  // Desintercalar bloques cortos/largos y comprobar síndromes Reed-Solomon == 0
  const numBlocks = numBlocksTable[version];
  const ecLen = ecPerBlockTable[version];
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const shortDataLen = shortBlockLen - ecLen;

  const dataBlocks: number[][] = Array.from({ length: numBlocks }, () => []);
  const eccBlocks: number[][] = Array.from({ length: numBlocks }, () => []);
  let idx = 0;
  for (let i = 0; i < shortDataLen + 1; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i !== shortDataLen || j >= numShortBlocks) dataBlocks[j].push(allCodewords[idx++]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (let j = 0; j < numBlocks; j++) eccBlocks[j].push(allCodewords[idx++]);
  }

  const gfMul = (a: number, b: number): number => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((b >>> i) & 1) * a;
    }
    return z;
  };
  for (let j = 0; j < numBlocks; j++) {
    const poly = dataBlocks[j].concat(eccBlocks[j]);
    let root = 1;
    for (let r = 0; r < ecLen; r++) {
      let syndrome = 0;
      for (const coef of poly) syndrome = gfMul(syndrome, root) ^ coef;
      expect(syndrome).toBe(0);
      root = gfMul(root, 0x02);
    }
  }

  const dataBytes = ([] as number[]).concat(...dataBlocks);
  const dataBits: number[] = [];
  for (const b of dataBytes) for (let i = 7; i >= 0; i--) dataBits.push((b >>> i) & 1);
  const readBits = (offset: number, count: number): number => {
    let v = 0;
    for (let i = 0; i < count; i++) v = (v << 1) | dataBits[offset + i];
    return v;
  };
  expect(readBits(0, 4)).toBe(0b0100); // Modo Byte
  const lenBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(4, lenBits);
  const out = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) out[i] = readBits(4 + lenBits + i * 8, 8);
  return new TextDecoder().decode(out);
}
