import { Routes } from '@angular/router';
import { adminGuard } from './core/admin.guard';
import { auditorGuard } from './core/auditor.guard';
import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  ...['avisos','reportes'].map(path=>({path,canActivate:[authGuard],loadComponent:()=>import('./pages/operations').then(m=>m.Operations)})),
  ...(['panel', 'carteras', 'presupuestos', 'recurrentes', 'deudas', 'metas', 'grupos'] as const).map(section => ({
    path: section,
    loadComponent: () => import('./pages/finance/finance').then(m => m.FinancePage),
    canActivate: [authGuard],
    data: {section},
  })),
  { path: 'login', loadComponent: () => import('./pages/login/login').then((m) => m.Login) },
  {
    path: 'admin',
    loadComponent: () => import('./pages/operations').then((m) => m.Operations),
    canActivate: [adminGuard],
  },
  {
    path: 'auditoria',
    loadComponent: () => import('./pages/auditoria/auditoria').then((m) => m.Auditoria),
    canActivate: [auditorGuard],
  },
  {
    path: 'estadisticas',
    loadComponent: () => import('./pages/estadisticas/estadisticas').then((m) => m.Estadisticas),
    canActivate: [auditorGuard],
  },
  {
    path: 'configuracion',
    loadComponent: () => import('./pages/configuracion/configuracion').then((m) => m.Configuracion),
    canActivate: [adminGuard],
  },
  {
    path: 'ia',
    loadComponent: () => import('./pages/ia/ia').then((m) => m.Ia),
    canActivate: [authGuard],
  },
  // El antiguo módulo Movimientos vive ahora dentro de Carteras.
  { path: 'usuario', pathMatch: 'full', redirectTo: 'carteras' },
  {
    path: 'perfil',
    loadComponent: () => import('./pages/perfil/perfil').then((m) => m.Perfil),
    canActivate: [authGuard],
  },
  { path: '', pathMatch: 'full', redirectTo: 'login' },
  // Una dirección desconocida lleva al panel; authGuard manda al inicio de sesión si no hay sesión.
  { path: '**', redirectTo: 'panel' },
];
