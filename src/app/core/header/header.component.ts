import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { Auth, Unsubscribe, User } from '@angular/fire/auth';
import { FcmService } from '../notifications/fcm.service';
import { Router, RouterLink } from '@angular/router';
import { MaterialModule } from '../../shared/material/material.module';
import { APP_VERSION } from '../app-version';
import { ConnectivityService } from '../connectivity.service';
import { AuthService } from '../../auth/auth.service';

@Component({
  selector: 'app-header',
  imports: [MaterialModule, RouterLink],
  templateUrl: './header.component.html',
  styleUrls: ['./header.component.scss'],
})
export class HeaderComponent implements OnInit, OnDestroy {
  readonly connectivity = inject(ConnectivityService);

  isLoggedIn = false;
  isAdmin = false;
  user: User | null = null;
  avatarBroken = false;
  readonly appVersion = APP_VERSION;
  private unsub?: Unsubscribe;

  constructor(
    private auth: Auth,
    private fcm: FcmService,
    private router: Router,
    private authService: AuthService,
  ) {}

  ngOnInit() {
    this.user = this.auth.currentUser;
    this.isLoggedIn = !!this.auth.currentUser;

    this.unsub = this.auth.onAuthStateChanged(async (u) => {
      this.user = u;
      this.avatarBroken = false;
      this.isLoggedIn = !!u;
      this.isAdmin = false;
      if (!u) return;

      // Rôle admin d'abord : ne pas le bloquer derrière le prompt de notifications.
      try {
        const token = await u.getIdTokenResult();
        this.isAdmin = token.claims['admin'] === true;
      } catch {
        this.isAdmin = false;
      }
      // Notifications en arrière-plan (fire-and-forget, échec non bloquant).
      void this.fcm.init().catch(() => undefined);
    });
  }

  ngOnDestroy(): void {
    this.unsub?.();
  }

  async logout() {
    await this.authService.logout();
    this.router.navigateByUrl('/login');
  }

  get displayName(): string {
    return this.user?.displayName?.trim() || this.user?.email?.split('@')[0] || 'Profil';
  }

  get avatarUrl(): string | null {
    return this.avatarBroken ? null : this.user?.photoURL || null;
  }

  onAvatarError(): void {
    this.avatarBroken = true;
  }

  get initials(): string {
    const source = this.user?.displayName || this.user?.email || 'AJ';
    return source
      .split(/[ .@_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
  }
}
