import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Auth,
  authState,
  confirmPasswordReset,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  User,
  verifyPasswordResetCode,
} from '@angular/fire/auth';
import { Observable, firstValueFrom } from 'rxjs';
import { map, shareReplay } from 'rxjs/operators';

/**
 * Authentification AssosJeu.
 *
 * Modèle : les comptes sont créés par un admin (côté Cloud Function, sans mot
 * de passe). L'utilisateur reçoit un email avec un lien d'action Firebase qui
 * le mène sur /auth/action où il définit son mot de passe (1ère connexion).
 * Le même mécanisme sert pour « mot de passe oublié ».
 * → Pas d'inscription publique, pas de connexion Google.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private injector = inject(EnvironmentInjector);
  private auth = inject(Auth);

  /** 🔄 Flux de l'utilisateur connecté, zone-aware */
  readonly user$: Observable<User | null> = runInInjectionContext(this.injector, () =>
    authState(this.auth).pipe(shareReplay(1)),
  );

  /** ✅ Simple booléen dérivé */
  readonly isLoggedIn$ = this.user$.pipe(map((u) => !!u));

  /** 🔐 Connexion email / mot de passe */
  login(email: string, pass: string) {
    return runInInjectionContext(this.injector, () =>
      signInWithEmailAndPassword(this.auth, email.trim(), pass),
    );
  }

  /** 🔁 Envoie l'email de (ré)initialisation du mot de passe */
  resetPassword(email: string) {
    return runInInjectionContext(this.injector, () =>
      sendPasswordResetEmail(this.auth, email.trim()),
    );
  }

  /** ✔️ Vérifie un oobCode et renvoie l'email associé (page /auth/action) */
  verifyResetCode(oobCode: string): Promise<string> {
    return runInInjectionContext(this.injector, () =>
      verifyPasswordResetCode(this.auth, oobCode),
    );
  }

  /** 🔑 Définit le nouveau mot de passe à partir d'un oobCode valide */
  confirmReset(oobCode: string, newPassword: string): Promise<void> {
    return runInInjectionContext(this.injector, () =>
      confirmPasswordReset(this.auth, oobCode, newPassword),
    );
  }

  /** 🚪 Déconnexion */
  logout() {
    return runInInjectionContext(this.injector, () => signOut(this.auth));
  }

  /** (optionnel) Récupère l'utilisateur courant une seule fois */
  async getCurrentUser(): Promise<User | null> {
    return firstValueFrom(this.user$);
  }
}
