import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Auth,
  authState,
  confirmPasswordReset,
  signInWithEmailAndPassword,
  signOut,
  User,
  verifyPasswordResetCode,
} from '@angular/fire/auth';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { Observable, firstValueFrom } from 'rxjs';
import { map, shareReplay } from 'rxjs/operators';
import { PresenceService } from '../features/chat/presence.service';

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
  private functions = inject(Functions);
  private presence = inject(PresenceService);

  /** Flux de l'utilisateur connecté, zone-aware */
  readonly user$: Observable<User | null> = runInInjectionContext(this.injector, () =>
    authState(this.auth).pipe(shareReplay(1)),
  );

  readonly isLoggedIn$ = this.user$.pipe(map((u) => !!u));

  login(email: string, pass: string) {
    return runInInjectionContext(this.injector, () =>
      signInWithEmailAndPassword(this.auth, email.trim(), pass),
    );
  }

  /** Envoie l'email de réinitialisation via la Cloud Function (Brevo). */
  async resetPassword(email: string): Promise<void> {
    const call = httpsCallable<{ email: string }, { ok: boolean }>(
      this.functions,
      'requestPasswordReset',
    );
    await call({ email: email.trim() });
  }

  verifyResetCode(oobCode: string): Promise<string> {
    return runInInjectionContext(this.injector, () =>
      verifyPasswordResetCode(this.auth, oobCode),
    );
  }

  confirmReset(oobCode: string, newPassword: string): Promise<void> {
    return runInInjectionContext(this.injector, () =>
      confirmPasswordReset(this.auth, oobCode, newPassword),
    );
  }

  async logout(): Promise<void> {
    // Repasse hors-ligne AVANT signOut (l'écriture RTDB exige encore l'auth).
    await this.presence.goOffline().catch(() => undefined);
    await runInInjectionContext(this.injector, () => signOut(this.auth));
  }

  async getCurrentUser(): Promise<User | null> {
    return firstValueFrom(this.user$);
  }
}
