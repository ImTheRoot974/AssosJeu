import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/**
 * Garde de route admin : autorise uniquement les utilisateurs portant le custom
 * claim Firebase `admin === true` (défini côté Cloud Function `setAdmin`).
 * Attend la restauration de la session via AuthService.user$ (sinon, au F5,
 * currentUser est encore null et l'admin serait éjecté vers /login).
 * Le claim est revérifié côté serveur sur chaque appel sensible ; ce guard ne
 * fait que protéger l'UI.
 */
export const adminGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  const user = await authService.getCurrentUser();
  if (!user) {
    return router.createUrlTree(['/login']);
  }

  try {
    const token = await user.getIdTokenResult();
    if (token.claims['admin'] === true) return true;
  } catch {
    /* ignore */
  }
  return router.createUrlTree(['/']);
};
