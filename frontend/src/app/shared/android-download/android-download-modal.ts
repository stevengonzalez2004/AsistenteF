import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, HostListener, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { APK_RELEASE } from '../../core/apk-release';
import { buildQrSvgModel } from '../../core/qr-svg';

@Component({
  selector: 'app-android-download-modal',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open) {
      <div class="apk-backdrop" (click)="onBackdropClick($event)" role="presentation">
        <div
          class="apk-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="apk-dialog-title"
          (click)="$event.stopPropagation()"
        >
          <button
            type="button"
            class="apk-close-btn"
            (click)="cerrar()"
            aria-label="Cerrar descarga de Android"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>

          <div class="apk-hero">
            <div class="apk-hero-badge">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M17.52 9.47l1.39-2.4a.45.45 0 0 0-.16-.61.45.45 0 0 0-.61.16l-1.41 2.43a8.88 8.88 0 0 0-9.46 0L5.86 6.62a.45.45 0 0 0-.61-.16.45.45 0 0 0-.16.61l1.39 2.4A8.1 8.1 0 0 0 2 16.5h20a8.1 8.1 0 0 0-4.48-7.03zM8.5 14a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm7 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z"/>
              </svg>
              <span>APP OFICIAL ANDROID · INSTALACIÓN DIRECTA</span>
            </div>
            <h2 id="apk-dialog-title">Descargar App Android (APK)</h2>
            <p class="apk-hero-desc">
              Lleva tus carteras multidivisa, metas y presupuestos en tu teléfono con sincronización en vivo y la misma verificación MFA/2FA de la versión web.
            </p>
            <div class="apk-chips">
              <span class="apk-chip">Versión {{ release.version }}</span>
              <span class="apk-chip">Tamaño {{ release.sizeLabel }}</span>
              <span class="apk-chip">{{ release.minAndroid }}</span>
            </div>
            <a
              class="apk-download-btn"
              [href]="release.downloadUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Descargar {{ release.fileName }}</span>
            </a>
          </div>

          <div class="apk-body">
            <div class="apk-grid">
              <div class="apk-qr-card">
                <div class="apk-qr-frame">
                  <svg
                    class="apk-qr-svg"
                    [attr.viewBox]="qr.viewBox"
                    width="164"
                    height="164"
                    role="img"
                    aria-label="Código QR de descarga de AsistenteFinanciero.apk"
                  >
                    <rect [attr.width]="qr.totalSize" [attr.height]="qr.totalSize" fill="#ffffff" />
                    <path [attr.d]="qr.path" fill="#000000" shape-rendering="crispEdges" />
                  </svg>
                </div>
                <p class="apk-qr-caption">Escanea desde tu teléfono para descargar el APK directamente.</p>
              </div>

              <div class="apk-steps-card">
                <h3>Instalación en 3 pasos</h3>
                <ol class="apk-steps">
                  <li>
                    <span class="apk-step-num">1</span>
                    <span>Descarga <strong>{{ release.fileName }}</strong> con el botón principal o escaneando el código QR.</span>
                  </li>
                  <li>
                    <span class="apk-step-num">2</span>
                    <span>Cuando Android lo solicite, habilita <strong>«Instalar aplicaciones desconocidas»</strong> para tu navegador.</span>
                  </li>
                  <li>
                    <span class="apk-step-num">3</span>
                    <span>Abre la aplicación e inicia sesión con tu misma cuenta web y código MFA/2FA.</span>
                  </li>
                </ol>
              </div>
            </div>

            <div class="apk-integrity-box">
              <div class="apk-integrity-head">
                <span class="apk-integrity-label">Verificación de integridad · SHA-256</span>
                <button type="button" class="apk-copy-btn" (click)="copiarSha256()">
                  {{ copiado() ? '¡Copiado!' : 'Copiar SHA-256' }}
                </button>
              </div>
              <code class="apk-sha256">{{ release.sha256 }}</code>
            </div>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .apk-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(6,10,18,.76);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
    .apk-dialog{position:relative;width:min(760px,100%);max-height:calc(100dvh - 32px);overflow-y:auto;border-radius:20px;background:var(--app-bg-card,#fff);border:1px solid var(--af-border,#2a2d33);box-shadow:0 24px 64px rgba(0,0,0,.45);color:var(--app-text-primary,#111827)}
    .apk-close-btn{position:absolute;top:14px;right:14px;z-index:2;display:grid;place-items:center;width:36px;height:36px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(0,0,0,.35);color:#fff;cursor:pointer}
    .apk-close-btn:hover{background:rgba(0,0,0,.6)}
    .apk-hero{padding:28px 28px 24px;background:radial-gradient(520px 260px at 90% 0%,#1f6fe566,transparent 68%),radial-gradient(420px 240px at 0% 100%,#1f6fe555,transparent 65%),#0b1120;color:#eaf2ff;border-bottom:1px solid rgba(255,255,255,.08)}
    .apk-hero-badge{display:inline-flex;align-items:center;gap:8px;padding:5px 12px;border-radius:999px;background:rgba(111,176,255,.14);border:1px solid rgba(111,176,255,.4);color:#8cc4ff;font-size:.7rem;font-weight:750;letter-spacing:.04em}
    .apk-hero h2{margin:14px 0 8px;font-size:clamp(1.5rem,3vw,2rem);line-height:1.15;letter-spacing:-.025em;color:#fff}
    .apk-hero-desc{margin:0;max-width:56ch;font-size:.9375rem;line-height:1.55;color:#c9daf5}
    .apk-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
    .apk-chip{display:inline-flex;align-items:center;padding:4px 10px;border-radius:8px;background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.14);color:#e5eefc;font-size:.75rem;font-weight:600}
    .apk-download-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;margin-top:20px;min-height:48px;padding:12px 24px;border-radius:12px;background:#1f6fe5;color:#fff;font-weight:700;font-size:.95rem;text-decoration:none;box-shadow:0 8px 24px rgba(31,111,229,.38);transition:transform .12s ease,background .15s ease}
    .apk-download-btn:hover{background:#185cc2;transform:translateY(-1px)}
    .apk-download-btn:focus-visible,.apk-copy-btn:focus-visible,.apk-close-btn:focus-visible{outline:3px solid var(--af-focus,#6fb0ff);outline-offset:2px}
    .apk-body{padding:22px 28px 26px;display:flex;flex-direction:column;gap:16px}
    .apk-grid{display:grid;grid-template-columns:204px minmax(0,1fr);gap:18px;align-items:stretch}
    .apk-qr-card,.apk-steps-card{padding:16px;border-radius:14px;background:var(--af-soft,#f3f4f6);border:1px solid var(--af-border,#d1d5db)}
    .apk-qr-card{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px}
    .apk-qr-frame{display:inline-flex;padding:8px;border-radius:10px;background:#fff;border:1px solid #d1d5db}
    .apk-qr-svg{display:block;width:156px;max-width:100%;aspect-ratio:1/1;height:auto}
    .apk-qr-caption{margin:0;font-size:.75rem;line-height:1.4;color:var(--af-muted,#65758b)}
    .apk-steps-card h3{margin:0 0 12px;font-size:.95rem;font-weight:700}
    .apk-steps{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px}
    .apk-steps li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px;align-items:start;font-size:.875rem;line-height:1.45}
    .apk-step-num{display:grid;place-items:center;width:24px;height:24px;border-radius:999px;background:var(--af-primary-bg,#1f6fe5);color:var(--af-primary-text,#fff);font-size:.75rem;font-weight:700}
    .apk-integrity-box{padding:14px 16px;border-radius:12px;background:var(--af-soft,#f3f4f6);border:1px solid var(--af-border,#d1d5db);display:flex;flex-direction:column;gap:8px}
    .apk-integrity-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .apk-integrity-label{font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--af-muted,#65758b)}
    .apk-copy-btn{min-height:34px;padding:6px 12px;border-radius:999px;border:1px solid var(--af-border-strong,#9ca3af);background:var(--app-bg-card,#fff);color:var(--app-text-primary,#111827);font:inherit;font-size:.75rem;font-weight:650;cursor:pointer}
    .apk-copy-btn:hover{background:var(--af-soft,#e5e7eb)}
    .apk-sha256{display:block;padding:8px 10px;border-radius:8px;background:var(--app-bg-card,#fff);border:1px solid var(--af-border,#d1d5db);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.75rem;word-break:break-all;user-select:all}
    @media (max-width:680px){
      .apk-hero{padding:24px 20px 20px}
      .apk-body{padding:18px 20px 22px}
      .apk-grid{grid-template-columns:1fr}
      .apk-download-btn{width:100%}
    }
  `],
})
export class AndroidDownloadModal {
  @Input() open = false;
  @Output() readonly closed = new EventEmitter<void>();

  readonly release = APK_RELEASE;
  readonly qr = buildQrSvgModel(APK_RELEASE.downloadUrl);
  readonly copiado = signal(false);
  private readonly destroyRef = inject(DestroyRef);
  private copyTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copyTimer) clearTimeout(this.copyTimer);
    });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open) this.cerrar();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.cerrar();
  }

  cerrar(): void {
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
      this.copyTimer = undefined;
    }
    this.copiado.set(false);
    this.closed.emit();
  }

  copiarSha256(): void {
    if (!navigator?.clipboard?.writeText) return;
    navigator.clipboard.writeText(this.release.sha256).then(
      () => {
        if (this.copyTimer) clearTimeout(this.copyTimer);
        this.copiado.set(true);
        this.copyTimer = setTimeout(() => {
          this.copyTimer = undefined;
          this.copiado.set(false);
        }, 2500);
      },
      () => {},
    );
  }
}
