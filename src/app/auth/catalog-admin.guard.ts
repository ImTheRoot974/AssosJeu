import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { GamesService } from '../services/games.service';

export const catalogAdminGuard: CanActivateFn = async () => {
  const games = inject(GamesService);
  const router = inject(Router);

  try {
    const allowed = await games.canManageCatalog();
    if (allowed) return true;
  } catch {
    // not admin
  }
  return router.createUrlTree(['/']);
};
