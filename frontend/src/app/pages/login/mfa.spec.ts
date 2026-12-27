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
});
