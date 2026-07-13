import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/**
 * Garde d'authentification. Attend la restauration de la session (authState)
 * avant de décider, via le flux partagé AuthService.user$.
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  const user = await authService.getCurrentUser();
  return user
    ? true
    : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};
