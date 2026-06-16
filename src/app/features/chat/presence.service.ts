import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  Database,
  ref,
  set,
  onValue,
  onDisconnect,
  serverTimestamp,
  objectVal,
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
  private started = false;

  /** À appeler une fois l'utilisateur connecté. */
  goOnline(uid: string): void {
    if (this.started) return;
    this.started = true;

    runInInjectionContext(this.injector, () => {
      const connectedRef = ref(this.db, '.info/connected');
      const statusRef = ref(this.db, `status/${uid}`);

      onValue(connectedRef, (snap) => {
        if (snap.val() === false) return;
        // Programme le passage hors-ligne *avant* de se déclarer en ligne.
        onDisconnect(statusRef)
          .set({ state: 'offline', lastChanged: serverTimestamp() })
          .then(() => set(statusRef, { state: 'online', lastChanged: serverTimestamp() }))
          .catch(() => undefined);
      });
    });
  }

  /** Flux de présence d'un utilisateur donné. */
  presence$(uid: string): Observable<Presence | null> {
    return runInInjectionContext(this.injector, () =>
      objectVal<Presence>(ref(this.db, `status/${uid}`)),
    );
  }
}
