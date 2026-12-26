import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ActivatedRoute, Router, UrlTree, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { Auditoria } from './auditoria';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { auditorGuard } from '../../core/auditor.guard';
import { adminGuard } from '../../core/admin.guard';
import { AuditoriaBitacoraData, DashboardAdminData } from '../../core/models';
import { FinancePage } from '../finance/finance';
import { FinanceService } from '../../core/finance.service';
import { CurrencyService, formatCurrency } from '../../core/currency.service';
import { SnackbarService } from '../../core/snackbar.service';
import { Operations } from '../operations';
import { Ia } from '../ia/ia';
import { Perfil } from '../perfil/perfil';

const mockDashboard: DashboardAdminData = {
  moneda: 'USD',
  kpis: {
    balanceGlobal: { valor: 1000, variacion: null },
    balanceDisponible: { valor: 800, variacion: null },
    ingresosMes: { valor: 500, variacion: null },
    gastosMes: { valor: 200, variacion: null },
    usuariosRegistrados: { valor: 12, variacion: null },
    usuariosActivos: { valor: 9, variacion: null },
    cantidadMovimientos: { valor: 45, variacion: null },
    variacionMensual: { valor: 0, variacion: null },
  },
  actividadReciente: { ultimosMovimientos: [], ultimosUsuarios: [], ultimosLogins: [] },
  charts: { tendenciaMensual: [], movimientosPorDia: [], categoriasMasUsadas: [], topUsuarios: [] },
  servidor: { estado: 'UP', uptimeSegundos: 120, timestamp: '2026-12-26T00:00:00Z' },
  baseDatos: { estado: 'UP' },
};

const mockBitacora: AuditoriaBitacoraData = {
  resumen: {
    totalEventos: 3,
    eventosUltimas24h: 2,
    usuariosPorRol: { USUARIO: 10, ADMINISTRADOR: 1, AUDITOR: 1 },
    accionesFrecuentes: [{ accion: 'LOGIN', cantidad: 2 }],
  },
  eventos: [
    {
      id: 1,
      usuario_id: 7,
      usuario_nombre: 'Ana Auditora',
      usuario_correo: 'auditor@local.test',
      usuario_rol: 'AUDITOR',
      accion: 'LOGIN',
      entidad: 'auth',
      entidad_id: 7,
      detalle: null,
      creado_en: '2026-12-26T10:30:00Z',
    },
  ],
  meta: { total: 1, page: 1, limit: 25 },
};

describe('Rol AUDITOR y AuthService', () => {
  it('identifica correctamente al AUDITOR como solo lectura con acceso a auditoría', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const auth = TestBed.inject(AuthService);
    auth.usuario.set({ id: 7, nombre: 'Ana', correo: 'auditor@local.test', rol: 'AUDITOR' });

    expect(auth.isAuditor()).toBeTrue();
    expect(auth.isReadOnly()).toBeTrue();
    expect(auth.canViewAudit()).toBeTrue();
    expect(auth.isAdmin()).toBeFalse();
    expect(auth.isUser()).toBeFalse();
  });
});

describe('Guardas para AUDITOR', () => {
  const sesion = { token: 't' as string | null, admin: false, auditor: false, user: false };
  const serialize = (r: boolean | UrlTree) => TestBed.inject(Router).serializeUrl(r as UrlTree);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            getToken: () => sesion.token,
            isAdmin: () => sesion.admin,
            isAuditor: () => sesion.auditor,
            isUser: () => sesion.user,
          },
        },
      ],
    });
  });

  it('auditorGuard permite ADMINISTRADOR y AUDITOR, bloquea USUARIO y anónimo', () => {
    Object.assign(sesion, { token: 't', admin: true, auditor: false, user: false });
    expect(TestBed.runInInjectionContext(() => auditorGuard({} as never, {} as never))).toBeTrue();

    Object.assign(sesion, { token: 't', admin: false, auditor: true, user: false });
    expect(TestBed.runInInjectionContext(() => auditorGuard({} as never, {} as never))).toBeTrue();

    Object.assign(sesion, { token: 't', admin: false, auditor: false, user: true });
    expect(serialize(TestBed.runInInjectionContext(() => auditorGuard({} as never, {} as never)) as UrlTree)).toBe('/panel');

    Object.assign(sesion, { token: null, admin: false, auditor: false, user: false });
    expect(serialize(TestBed.runInInjectionContext(() => auditorGuard({} as never, {} as never)) as UrlTree)).toBe('/login?motivo=auditoria');
  });

  it('adminGuard redirige al AUDITOR hacia /auditoria', () => {
    Object.assign(sesion, { token: 't', admin: false, auditor: true, user: false });
    expect(serialize(TestBed.runInInjectionContext(() => adminGuard({} as never, {} as never)) as UrlTree)).toBe('/auditoria');
  });
});

describe('Vista Auditoría', () => {
  it('renderiza indicadores, bitácora y usuarios en solo lectura sin acciones de edición', async () => {
    const api = jasmine.createSpyObj<ApiService>('ApiService', [
      'obtenerDashboardAdmin',
      'obtenerBitacoraAuditoria',
      'listarUsuarios',
    ]);
    api.obtenerDashboardAdmin.and.returnValue(of(mockDashboard));
    api.obtenerBitacoraAuditoria.and.returnValue(of(mockBitacora));
    api.listarUsuarios.and.returnValue(
      of({
        data: [
          {
            id: 1,
            nombre: 'Usuario Demo',
            correo: 'demo@local.test',
            rol: 'USUARIO',
            movimientos_count: 5,
            balance_total: 100,
          },
        ],
        meta: { total: 1, page: 1, limit: 50 },
      }),
    );

    await TestBed.configureTestingModule({
      imports: [Auditoria],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: AuthService, useValue: { isAuditor: () => true, isAdmin: () => false } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Auditoria);
    fixture.detectChanges();

    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Modo Auditor · Solo lectura');
    expect(html).toContain('auditor@local.test');
    expect(html).toContain('LOGIN');
    expect(html).toContain('demo@local.test');
    expect(html).not.toContain('Editar');
    expect(html).not.toContain('Eliminar');
    expect(html).not.toContain('Desactivar');

    fixture.componentInstance.accion = 'LOGIN';
    fixture.componentInstance.entidad = 'auth';
    fixture.componentInstance.aplicarFiltros();
    expect(api.obtenerBitacoraAuditoria).toHaveBeenCalledWith({
      page: 1,
      limit: 25,
      accion: 'LOGIN',
      entidad: 'auth',
    });
  });
});

describe('Ocultamiento de escritura en modo AUDITOR', () => {
  it('oculta acciones de mutación en Carteras', async () => {
    const presentacion = signal('USD');
    await TestBed.configureTestingModule({
      imports: [FinancePage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { data: of({ section: 'carteras' }) } },
        {
          provide: AuthService,
          useValue: {
            usuario: signal({ id: 7, nombre: 'Ana', correo: 'auditor@local.test', rol: 'AUDITOR' }),
            isAuditor: () => true,
            isAdmin: () => false,
            actualizarUsuarioLocal: () => {},
          },
        },
        {
          provide: FinanceService,
          useValue: {
            get: (path: string) =>
              of(path === 'carteras' ? [{ id: 1, nombre: 'Banco', moneda: 'USD', saldo_actual: '100.00' }] : []),
          },
        },
        {
          provide: ApiService,
          useValue: { listarMisMovimientos: () => of([]), registrarMovimiento: () => of({}) },
        },
        { provide: SnackbarService, useValue: { exito: () => {}, error: () => {} } },
        {
          provide: CurrencyService,
          useValue: {
            presentacion,
            codigo: presentacion,
            presentables: signal([{ codigo: 'USD', nombre: 'Dólar' }]),
            guardando: signal(false),
            tasasFecha: signal('2026-10-23'),
            converted: (v: unknown) => String(v),
            display: (v: unknown, c: string) => formatCurrency(v as string, c),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).not.toContain('Nueva cartera');
    expect(html).not.toContain('Nuevo movimiento');
    expect(html).not.toContain('Transferir');
    expect(html).not.toContain('Carga rápida');
    expect(html).toContain('Exportar CSV');
  });

  it('oculta acciones de mutación en Notificaciones (Operations)', async () => {
    await TestBed.configureTestingModule({
      imports: [Operations],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { routeConfig: { path: 'avisos' } } } },
        {
          provide: AuthService,
          useValue: { isAuditor: () => true, isAdmin: () => false },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Operations);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/finanzas/avisos')
      .flush({ success: true, data: { alertas: true, items: [{ id: 1, mensaje: 'Aviso 1', leido: false, fecha: '2026-12-26T00:00:00Z' }] } });
    await fixture.whenStable();
    fixture.detectChanges();

    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Aviso 1');
    expect(html).not.toContain('Marcar todas como leídas');
    expect(html).not.toContain('Marcar como leída');
    expect(html).not.toContain('alertas financieras');
  });

  it('oculta el envío de preguntas en Asistente IA', async () => {
    await TestBed.configureTestingModule({
      imports: [Ia],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: { isAuditor: () => true, isAdmin: () => false },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Ia);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/ia/historial').flush({ data: [] });
    httpMock.expectOne('/api/ia/estado').flush({ data: { enabled: true, message: 'IA lista' } });
    fixture.detectChanges();

    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Modo Auditor · Solo lectura');
    expect((fixture.nativeElement as HTMLElement).querySelector('.chat-input-row')).toBeNull();
  });

  it('muestra Auditor (Solo lectura) y oculta edición en Perfil', async () => {
    const api = jasmine.createSpyObj<ApiService>('ApiService', ['obtenerMiPerfil']);
    api.obtenerMiPerfil.and.returnValue(
      of({
        id: 7,
        nombre: 'Ana Auditora',
        correo: 'auditor@local.test',
        rol: 'AUDITOR',
        tieneGoogle: false,
        tienePassword: true,
      }),
    );

    await TestBed.configureTestingModule({
      imports: [Perfil],
      providers: [
        { provide: ApiService, useValue: api },
        {
          provide: AuthService,
          useValue: {
            usuario: signal({ id: 7, nombre: 'Ana Auditora', correo: 'auditor@local.test', rol: 'AUDITOR' }),
            isAuditor: () => true,
            isAdmin: () => false,
            actualizarUsuarioLocal: () => {},
          },
        },
        { provide: SnackbarService, useValue: { exito: () => {}, error: () => {} } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Perfil);
    fixture.detectChanges();

    const html = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(html).toContain('Auditor (Solo lectura)');
    expect(html).not.toContain('Guardar cambios');
    expect(html).not.toContain('Elegir foto');
    expect(fixture.componentInstance.perfilForm.disabled).toBeTrue();
  });
});
