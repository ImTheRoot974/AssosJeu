import {
  Injectable,
  inject,
  EnvironmentInjector,
  NgZone,
  runInInjectionContext,
} from '@angular/core';
import { Auth, authState } from '@angular/fire/auth';
import { Messaging, getToken, onMessage, isSupported } from '@angular/fire/messaging';
import { Firestore, doc, setDoc, updateDoc, arrayUnion } from '@angular/fire/firestore';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class FcmService {
  private injector = inject(EnvironmentInjector);
  private messaging = inject(Messaging);
  private auth = inject(Auth);
  private db = inject(Firestore);
  private snack = inject(MatSnackBar);
  private router = inject(Router);
  private zone = inject(NgZone);

  private initialized = false;
  private swMessageBound = false;
  private messageUnsub?: () => void;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // Ecoute des clics de notification relayes par le service worker FCM.
    this.bindServiceWorkerMessages();

    // 1) Support navigateur.
    const supported = await runInInjectionContext(this.injector, () => isSupported());
    if (!supported) {
      console.warn('FCM non supporte sur ce navigateur.');
      return;
    }

    // 2) Permission utilisateur.
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      console.warn('Permission notifications refusee');
      return;
    }

    // 3) Service worker FCM dédié. Ne pas réutiliser le worker Angular.
    let swReg: ServiceWorkerRegistration | undefined;
    if ('serviceWorker' in navigator) {
      swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
        scope: '/firebase-cloud-messaging-push-scope',
      });
      await navigator.serviceWorker.ready;
    }

    // 4) Recuperation de l'utilisateur.
    const user = await runInInjectionContext(this.injector, () =>
      firstValueFrom(authState(this.auth)),
    );
    const uid = user?.uid;
    if (!uid) return;

    // 5) Token FCM.
    const token = await runInInjectionContext(this.injector, () =>
      getToken(this.messaging, {
        vapidKey: environment.firebase.vapidKey,
        serviceWorkerRegistration: swReg,
      }),
    );
    if (!token) return;

    // 6) Sauvegarde Firestore.
    const ref = await runInInjectionContext(this.injector, () => doc(this.db, 'users', uid));
    try {
      await runInInjectionContext(this.injector, async () =>
        updateDoc(ref, { fcmTokens: arrayUnion(token) }),
      );
    } catch {
      await setDoc(
        ref,
        {
          uid,
          displayName: user.displayName ?? null,
          email: user.email ?? null,
          photoURL: user.photoURL ?? null,
          fcmTokens: [token],
        },
        { merge: true },
      );
    }

    // 7) Ecoute foreground.
    this.messageUnsub?.();
    this.messageUnsub = runInInjectionContext(this.injector, () => {
      return onMessage(this.messaging, (payload) => {
        const title = payload.notification?.title || 'Notification AssosJeu';
        const body = payload.notification?.body || '';
        const ref = this.snack.open(body ? `${title} - ${body}` : title, 'Ouvrir', {
          duration: 6500,
          verticalPosition: 'bottom',
        });
        ref.onAction().subscribe(() => {
          const route =
            typeof payload.data?.['route'] === 'string' ? payload.data['route'] : '/profile';
          void this.router.navigateByUrl(route);
        });
      });
    });
  }

  private bindServiceWorkerMessages(): void {
    if (this.swMessageBound) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    this.swMessageBound = true;

    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { type?: string; route?: string } | undefined;
      if (!data || data.type !== 'NOTIFICATION_NAVIGATE') return;
      const route = typeof data.route === 'string' && data.route.startsWith('/') ? data.route : '/';
      this.zone.run(() => {
        void this.router.navigateByUrl(route);
      });
    });
  }
}
