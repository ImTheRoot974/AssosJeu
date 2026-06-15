import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Auth,
  GoogleAuthProvider,
  authState,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from '@angular/fire/auth';
import { Observable, firstValueFrom } from 'rxjs';
import { map, shareReplay } from 'rxjs/operators';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private injector = inject(EnvironmentInjector);
  private auth = inject(Auth);

  /** 🔄 Flux de l’utilisateur connecté, zone-aware */
  readonly user$: Observable<User | null> = runInInjectionContext(this.injector, () =>
    authState(this.auth).pipe(shareReplay(1))
  );

  /** ✅ Simple booléen dérivé */
  readonly isLoggedIn$ = this.user$.pipe(map((u) => !!u));

  /** 🔐 Connexion utilisateur */
  login(email: string, pass: string) {
    return runInInjectionContext(this.injector, () =>
      signInWithEmailAndPassword(this.auth, email.trim(), pass)
    );
  }

  /** 🧾 Inscription utilisateur */
  register(email: string, pass: string) {
    return runInInjectionContext(this.injector, () =>
      createUserWithEmailAndPassword(this.auth, email.trim(), pass)
    );
  }

  /** 🔁 Réinitialisation du mot de passe */
  resetPassword(email: string) {
    return runInInjectionContext(this.injector, () => sendPasswordResetEmail(this.auth, email.trim()));
  }

  /** 🔐 Connexion avec Google */
  loginWithGoogle() {
    return runInInjectionContext(this.injector, () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return signInWithPopup(this.auth, provider);
    });
  }

  /** 🚪 Déconnexion */
  logout() {
    return runInInjectionContext(this.injector, () => signOut(this.auth));
  }

  /** (optionnel) Récupère l’utilisateur courant une seule fois */
  async getCurrentUser(): Promise<User | null> {
    return firstValueFrom(this.user$);
  }
}
