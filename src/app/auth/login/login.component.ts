import { ChangeDetectionStrategy, Component, OnInit, signal } from '@angular/core';
import { AuthService } from '../auth.service';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from '../../shared/material/material.module';
import { OperationLoaderComponent } from '../../shared/operation-loader/operation-loader.component';

type AuthMode = 'login' | 'reset';

@Component({
  selector: 'app-login',
  imports: [FormsModule, MaterialModule, OperationLoaderComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent implements OnInit {
  mode: AuthMode = 'login';
  email = '';
  password = '';
  showPassword = false;
  errorMessage = '';
  successMessage = '';
  isBusy = signal(false);
  busyMessage = signal('Connexion en cours...');

  constructor(
    private auth: AuthService,
    private router: Router,
    private route: ActivatedRoute,
  ) {}

  async ngOnInit(): Promise<void> {
    const user = await this.auth.getCurrentUser();
    if (user) await this.navigateAfterAuth();
  }

  get title(): string {
    return this.mode === 'reset' ? 'Mot de passe oublié' : 'Connexion';
  }

  get subtitle(): string {
    if (this.mode === 'reset')
      return 'Entre ton email : tu recevras un lien pour définir ou réinitialiser ton mot de passe.';
    return 'Connecte-toi avec l’email fourni par l’administrateur.';
  }

  get submitLabel(): string {
    return this.mode === 'reset' ? 'Envoyer le lien' : 'Se connecter';
  }

  get canSubmit(): boolean {
    const emailOk = !!this.email.trim();
    if (this.mode === 'reset') return emailOk;
    return emailOk && !!this.password;
  }

  setMode(mode: AuthMode): void {
    this.mode = mode;
    this.errorMessage = '';
    this.successMessage = '';
    this.password = '';
  }

  async submit(): Promise<void> {
    if (!this.canSubmit || this.isBusy()) return;

    this.errorMessage = '';
    this.successMessage = '';
    this.setBusy(this.mode === 'reset' ? 'Envoi du lien...' : 'Connexion en cours...');

    try {
      if (this.mode === 'reset') {
        await this.auth.resetPassword(this.email);
        this.setMode('login');
        this.successMessage =
          'Si un compte existe pour cet email, un lien vient d’être envoyé.';
        return;
      }

      await this.auth.login(this.email, this.password);
      await this.navigateAfterAuth();
    } catch (e) {
      this.errorMessage = this.toErrorMessage(e);
    } finally {
      this.isBusy.set(false);
    }
  }

  private setBusy(message: string): void {
    this.busyMessage.set(message);
    this.isBusy.set(true);
  }

  private navigateAfterAuth(): Promise<boolean> {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl') || '/';
    return this.router.navigateByUrl(returnUrl);
  }

  private toErrorMessage(error: unknown): string {
    const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';

    switch (code) {
      case 'auth/invalid-email':
        return 'Adresse email invalide.';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Email ou mot de passe incorrect.';
      case 'auth/user-disabled':
        return 'Ce compte est désactivé. Contacte un administrateur.';
      case 'auth/too-many-requests':
        return 'Trop de tentatives. Réessaie plus tard.';
      default:
        return 'Impossible de finaliser l’authentification.';
    }
  }
}
