import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { AuthService } from '../../auth/auth.service';
import { NotificationService } from '../../shared/snackbar/notification.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-profile',
  imports: [MatButtonModule],
  template: `
    <section class="profile">
      <h1>Mon profil</h1>
      @if (user(); as u) {
        <p><strong>Email :</strong> {{ u.email }}</p>
        @if (u.displayName) {
          <p><strong>Nom :</strong> {{ u.displayName }}</p>
        }
      }
      <button mat-stroked-button color="warn" (click)="logout()">Se déconnecter</button>
    </section>
  `,
  styles: [
    `
      .profile {
        max-width: 720px;
        margin: 2rem auto;
        padding: 1rem;
        display: grid;
        gap: 0.75rem;
        justify-items: start;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileComponent {
  private authService = inject(AuthService);
  private notify = inject(NotificationService);
  private router = inject(Router);

  readonly user = toSignal(this.authService.user$, { initialValue: null });

  async logout(): Promise<void> {
    try {
      await this.authService.logout();
    } catch (e) {
      this.notify.fromError(e, 'Déconnexion impossible.');
      return;
    }
    this.router.navigateByUrl('/login');
  }
}
