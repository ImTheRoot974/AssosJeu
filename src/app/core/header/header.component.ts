import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { Auth, Unsubscribe, User } from '@angular/fire/auth';
import { FcmService } from '../notifications/fcm.service';
import { Router, RouterLink } from '@angular/router';
import { MaterialModule } from '../../shared/material/material.module';
import { MatDialog } from '@angular/material/dialog';
import { ScanModeComponent } from '../../features/scan/mode/scan-mode.component';
import { ScanMode } from '../../shared/model/scanMode.model';
import { ScanChoiceDialogComponent } from '../../features/scan/choice/scan-choice-dialog.component';
import { APP_VERSION } from '../app-version';
import { GamesService } from '../../services/games.service';
import { LoansService } from '../../services/loans.service';
import { ConnectivityService } from '../connectivity.service';

@Component({
  selector: 'app-header',
  imports: [MaterialModule, RouterLink],
  templateUrl: './header.component.html',
  styleUrls: ['./header.component.scss'],
})
export class HeaderComponent implements OnInit, OnDestroy {
  private dialog = inject(MatDialog);
  readonly connectivity = inject(ConnectivityService);

  isLoggedIn = false;
  canManageCatalog = false;
  user: User | null = null;
  avatarBroken = false;
  lateLoansCount = 0;
  readonly appVersion = APP_VERSION;
  private unsub?: Unsubscribe;
  private unsubLate?: () => void;

  constructor(
    private auth: Auth,
    private fcm: FcmService,
    private router: Router,
    private games: GamesService,
    private loans: LoansService,
  ) {}

  ngOnInit() {
    this.user = this.auth.currentUser;
    this.isLoggedIn = !!this.auth.currentUser;

    this.unsub = this.auth.onAuthStateChanged(async (u) => {
      this.user = u;
      this.avatarBroken = false;
      this.isLoggedIn = !!u;
      this.canManageCatalog = false;
      this.lateLoansCount = 0;
      this.unsubLate?.();
      this.unsubLate = undefined;

      if (u) {
        await this.fcm.init();
        try {
          this.canManageCatalog = await this.games.canManageCatalog();
        } catch {
          this.canManageCatalog = false;
        }
        this.unsubLate = this.loans.watchLateLoansCount(u.uid, (count) => {
          this.lateLoansCount = count;
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.unsub?.();
    this.unsubLate?.();
  }

  async logout() {
    await this.auth.signOut();
    this.router.navigateByUrl('/login');
  }

  openScan(): void {
    const ref = this.dialog.open(ScanChoiceDialogComponent, {
      width: '360px',
      height: '300px',
      autoFocus: false,
    });
    ref.afterClosed().subscribe((mode: ScanMode | undefined) => {
      if (!mode) return;
      // Ouvre la dialog de scan en passant le mode
      this.dialog.open(ScanModeComponent, {
        width: '520px',
        autoFocus: false,
        data: { mode },
      });
    });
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
    const source = this.user?.displayName || this.user?.email || 'LB';
    return source
      .split(/[ .@_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
  }
}
