import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

export const auditorGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.getToken() && (auth.isAdmin() || auth.isAuditor?.())) {
    return true;
  }

  if (auth.getToken() && auth.isUser()) {
    return router.createUrlTree(['/panel']);
  }

  return router.createUrlTree(['/login'], {
    queryParams: { motivo: 'auditoria' },
  });
};
