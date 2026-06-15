import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { Auth, User } from '@angular/fire/auth';
import { MaterialModule } from '../../shared/material/material.module';
import { AuthService } from '../../auth/auth.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-profile',
  imports: [MaterialModule],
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
export class ProfileComponent implements OnInit {
  private auth = inject(Auth);
  private authService = inject(AuthService);
  private router = inject(Router);

  user = signal<User | null>(null);

  ngOnInit(): void {
    this.user.set(this.auth.currentUser);
  }

  async logout(): Promise<void> {
    await this.authService.logout();
    this.router.navigateByUrl('/login');
  }
}
