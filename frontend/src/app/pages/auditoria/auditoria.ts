import { CommonModule, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AuditoriaBitacoraData, DashboardAdminData, UsuarioListado } from '../../core/models';

@Component({
  selector: 'app-auditoria',
  imports: [CommonModule, FormsModule, DatePipe],
  templateUrl: './auditoria.html',
  styleUrl: './auditoria.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Auditoria implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly cargando = signal(false);
  readonly error = signal('');
  readonly errorKpis = signal('');
  readonly errorUsuarios = signal('');

  readonly dashboard = signal<DashboardAdminData | null>(null);
  readonly bitacora = signal<AuditoriaBitacoraData | null>(null);
  readonly usuarios = signal<UsuarioListado[]>([]);
  readonly usuariosTotal = signal(0);

  accion = '';
  entidad = '';
  page = 1;
  readonly limit = 25;

  readonly totalPaginas = computed(() => {
    const meta = this.bitacora()?.meta;
    if (!meta || !meta.limit) return 1;
    return Math.max(1, Math.ceil(meta.total / meta.limit));
  });

  readonly eventos = computed(() => this.bitacora()?.eventos ?? []);
  readonly resumen = computed(() => this.bitacora()?.resumen ?? null);

  ngOnInit(): void {
    this.actualizarTodo();
  }

  actualizarTodo(): void {
    this.cargarDashboard();
    this.cargarBitacora();
    this.cargarUsuarios();
  }

  aplicarFiltros(): void {
    this.page = 1;
    this.cargarBitacora();
  }

  limpiarFiltros(): void {
    this.accion = '';
    this.entidad = '';
    this.page = 1;
    this.cargarBitacora();
  }

  cambiarPagina(delta: number): void {
    const siguiente = this.page + delta;
    if (siguiente < 1 || siguiente > this.totalPaginas()) return;
    this.page = siguiente;
    this.cargarBitacora();
  }

  cargarDashboard(): void {
    this.errorKpis.set('');
    this.api.obtenerDashboardAdmin().subscribe({
      next: (data) => this.dashboard.set(data),
      error: (err) => this.errorKpis.set(err?.error?.message || 'No se pudieron cargar los indicadores del sistema.'),
    });
  }

  cargarBitacora(): void {
    this.cargando.set(true);
    this.error.set('');
    this.api
      .obtenerBitacoraAuditoria({
        page: this.page,
        limit: this.limit,
        accion: this.accion.trim() || undefined,
        entidad: this.entidad.trim() || undefined,
      })
      .subscribe({
        next: (data) => {
          this.bitacora.set(data);
          this.cargando.set(false);
        },
        error: (err) => {
          this.cargando.set(false);
          this.error.set(err?.error?.message || 'No se pudo cargar la bitácora de auditoría.');
        },
      });
  }

  cargarUsuarios(): void {
    this.errorUsuarios.set('');
    this.api.listarUsuarios({ page: 1, limit: 50 }).subscribe({
      next: (res) => {
        this.usuarios.set(res.data || []);
        this.usuariosTotal.set(res.meta?.total ?? (res.data?.length || 0));
      },
      error: (err) => this.errorUsuarios.set(err?.error?.message || 'No se pudo cargar el listado de usuarios.'),
    });
  }
}
