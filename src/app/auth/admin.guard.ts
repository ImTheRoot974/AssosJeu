import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Auth } from '@angular/fire/auth';

/**
 * Garde de route admin : autorise uniquement les utilisateurs portant le custom
 * claim Firebase `admin === true` (défini côté Cloud Function `setAdmin`).
 * Le claim est vérifié côté serveur sur chaque appel sensible ; ce guard ne fait
 * que masquer/protéger l'UI.
 */
export const adminGuard: CanActivateFn = async () => {
  const auth = inject(Auth);
  const router = inject(Router);

  const user = auth.currentUser;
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
