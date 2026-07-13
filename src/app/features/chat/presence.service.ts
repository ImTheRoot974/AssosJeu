import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Database,
  ref,
  set,
  onValue,
  onDisconnect,
  serverTimestamp,
  objectVal,
  Unsubscribe,
} from '@angular/fire/database';
import { Observable } from 'rxjs';
import { Presence } from './chat.models';

/**
 * Présence en ligne via Realtime Database.
 * On s'appuie sur `.info/connected` + `onDisconnect()` : RTDB met le statut à
 * « offline » automatiquement quand la connexion tombe (fermeture onglet,
 * perte réseau…), ce que Firestore ne sait pas faire nativement.
 */
@Injectable({ providedIn: 'root' })
export class PresenceService {
  private injector = inject(EnvironmentInjector);
  private db = inject(Database);
  private currentUid: string | null = null;
  private connectedUnsub?: Unsubscribe;

  /** À appeler une fois l'utilisateur connecté (ré-attache si l'uid change). */
  goOnline(uid: string): void {
    if (this.currentUid === uid) return;
    if (this.currentUid) this.detach(this.currentUid); // changement de compte
    this.currentUid = uid;

    runInInjectionContext(this.injector, () => {
      const connectedRef = ref(this.db, '.info/connected');
      const statusRef = ref(this.db, `status/${uid}`);

      this.connectedUnsub = onValue(connectedRef, (snap) => {
        if (snap.val() === false) return;
        // Programme le passage hors-ligne *avant* de se déclarer en ligne.
        onDisconnect(statusRef)
          .set({ state: 'offline', lastChanged: serverTimestamp() })
          .then(() => set(statusRef, { state: 'online', lastChanged: serverTimestamp() }))
          .catch(() => undefined);
      });
    });
  }

  /**
   * À appeler AVANT signOut (tant que l'auth est encore valide) : repasse le
   * statut hors-ligne et détache les écouteurs. onDisconnect seul ne suffit pas
   * car il ne se déclenche qu'à la perte de connexion, pas à la déconnexion.
   */
  async goOffline(): Promise<void> {
    const uid = this.currentUid;
    if (!uid) return;
    this.detach(uid);
    await runInInjectionContext(this.injector, () =>
      set(ref(this.db, `status/${uid}`), { state: 'offline', lastChanged: serverTimestamp() }),
    ).catch(() => undefined);
  }

  private detach(uid: string): void {
    this.connectedUnsub?.();
    this.connectedUnsub = undefined;
    runInInjectionContext(this.injector, () => {
      onDisconnect(ref(this.db, `status/${uid}`))
        .cancel()
        .catch(() => undefined);
    });
    this.currentUid = null;
  }

  /** Flux de présence d'un utilisateur donné. */
  presence$(uid: string): Observable<Presence | null> {
    return runInInjectionContext(this.injector, () =>
      objectVal<Presence>(ref(this.db, `status/${uid}`)),
    );
  }
}
