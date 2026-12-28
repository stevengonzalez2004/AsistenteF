import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AndroidDownloadModal } from './android-download-modal';
import { APK_RELEASE } from '../../core/apk-release';
import { Login } from '../../pages/login/login';
import { App } from '../../app';
import { AuthService } from '../../core/auth.service';
import { environment } from '../../../environments/environment';

describe('Descarga App Android (APK)', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  afterEach(() => {
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
    localStorage.clear();
    document.documentElement.classList.remove('af-large-text', 'af-high-contrast');
  });

  it('renderiza enlace de descarga directa, QR SVG local, metadatos y SHA-256 con copia', async () => {
    const fetchSpy = spyOn(window, 'fetch');
    const writeTextSpy = jasmine.createSpy('writeText').and.resolveTo();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    await TestBed.configureTestingModule({
      imports: [AndroidDownloadModal],
    }).compileComponents();

    const fixture = TestBed.createComponent(AndroidDownloadModal);
    fixture.componentInstance.open = true;
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const downloadLink = el.querySelector('a.apk-download-btn') as HTMLAnchorElement;
    expect(downloadLink).not.toBeNull();
    expect(downloadLink.getAttribute('href')).toBe(
      'https://github.com/stevengonzalez2004/AsistenteF/releases/latest/download/AsistenteFinanciero.apk',
    );

    const qrSvg = el.querySelector('svg.apk-qr-svg') as SVGElement;
    expect(qrSvg).not.toBeNull();
    expect(qrSvg.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff');
    expect(qrSvg.querySelector('path')?.getAttribute('d')).toMatch(/^M\d+,\d+h1v1h-1z/);
    expect(el.querySelector('img')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    const text = el.textContent || '';
    expect(text).toContain('Descargar App Android (APK)');
    expect(text).toContain('v2.1.4');
    expect(text).toContain(APK_RELEASE.sizeLabel);
    expect(text).toContain('Instalar aplicaciones desconocidas');
    expect(el.querySelectorAll('.apk-steps li').length).toBe(3);

    const shaEl = el.querySelector('code.apk-sha256');
    expect(shaEl?.textContent?.trim()).toMatch(/^[a-f0-9]{64}$/);
    expect(shaEl?.textContent?.trim()).toBe(APK_RELEASE.sha256);

    const copyBtn = el.querySelector('button.apk-copy-btn') as HTMLButtonElement;
    copyBtn.click();
    expect(writeTextSpy).toHaveBeenCalledWith(APK_RELEASE.sha256);

    let closedEmitted = false;
    fixture.componentInstance.closed.subscribe(() => { closedEmitted = true; });
    (el.querySelector('button.apk-close-btn') as HTMLButtonElement).click();
    expect(closedEmitted).toBeTrue();
  });

  it('abre el modal de descarga APK desde /login', async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    httpMock.match(`${environment.apiBaseUrl}/auth/google/config`).forEach((r) => r.flush({ enabled: false, clientId: null }));

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.apk-dialog')).toBeNull();

    const btn = el.querySelector('button.store-callout-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    btn.click();
    fixture.detectChanges();

    expect(el.querySelector('.apk-dialog')).not.toBeNull();
    expect(el.querySelector('a.apk-download-btn')?.getAttribute('href')).toBe(APK_RELEASE.downloadUrl);
    httpMock.verify();
  });

  it('abre y cierra el modal de descarga APK desde la navegación autenticada en App', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    TestBed.inject(AuthService).usuario.set({ id: 1, nombre: 'Prueba', correo: 'prueba@local.test', rol: 'USUARIO' } as any);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/configuracion').flush({ success: true, data: { nombre_sistema: 'Asistente Financiero' } });
    httpMock.expectOne('/api/finanzas/preferencias').flush({ success: true, data: { moneda: 'USD', puede_cambiar: true, motivo: null, monedas: [], monedas_con_tasa: ['USD', 'EUR', 'MXN'] } });
    httpMock.match((r) => r.url.startsWith('/api/finanzas/tasas')).forEach((r) => r.flush({ success: true, data: {} }));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const navApkBtn = el.querySelector('button.nav-apk-btn') as HTMLButtonElement;
    expect(navApkBtn).not.toBeNull();
    navApkBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('.apk-dialog')).not.toBeNull();

    fixture.componentInstance.closeMenus();
    fixture.detectChanges();
    expect(el.querySelector('.apk-dialog')).toBeNull();
    httpMock.verify();
  });
});
