import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivate, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Auth, authState, User } from '@angular/fire/auth';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class AuthGuard implements CanActivate {
  private injector = inject(EnvironmentInjector);
  private auth = inject(Auth);
  private router = inject(Router);

  async canActivate(_route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Promise<boolean | UrlTree> {
    // ✅ Exécute dans un contexte d’injection Angular (évite les warnings)
    const user: User | null = await runInInjectionContext(this.injector, async () =>
      firstValueFrom(authState(this.auth))
    );

    // 🔐 Si pas d’utilisateur → redirection vers /login
    return user ? true : this.router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
  }
}
