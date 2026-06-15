import { ChangeDetectionStrategy, Component, OnInit, signal } from '@angular/core';
import { AuthService } from '../auth.service';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from '../../shared/material/material.module';
import { OperationLoaderComponent } from '../../shared/operation-loader/operation-loader.component';

type AuthMode = 'login' | 'register' | 'reset';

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
  confirmPassword = '';
  showPassword = false;
  showConfirmPassword = false;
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
    if (this.mode === 'register') return 'Créer un compte';
    if (this.mode === 'reset') return 'Mot de passe oublié';
    return 'Connexion';
  }

  get subtitle(): string {
    if (this.mode === 'register') return 'Crée ton espace pour retrouver ta ludothèque partout.';
    if (this.mode === 'reset')
      return 'Entre ton email et Firebase t’enverra un lien de réinitialisation.';
    return 'Connecte-toi pour gérer tes jeux, prêts et retours.';
  }

  get submitLabel(): string {
    if (this.mode === 'register') return 'Créer le compte';
    if (this.mode === 'reset') return 'Envoyer le lien';
    return 'Se connecter';
  }

  get canSubmit(): boolean {
    const emailOk = !!this.email.trim();
    if (this.mode === 'reset') return emailOk;
    if (this.mode === 'register') {
      return emailOk && this.password.length >= 6 && this.password === this.confirmPassword;
    }
    return emailOk && !!this.password;
  }

  setMode(mode: AuthMode): void {
    this.mode = mode;
    this.errorMessage = '';
    this.successMessage = '';
    this.password = '';
    this.confirmPassword = '';
  }

  async submit(): Promise<void> {
    if (!this.canSubmit || this.isBusy()) return;

    this.errorMessage = '';
    this.successMessage = '';
    this.setBusy(this.mode === 'reset' ? 'Envoi du lien...' : 'Connexion en cours...');

    try {
      if (this.mode === 'register') {
        await this.auth.register(this.email, this.password);
        await this.navigateAfterAuth();
        return;
      }

      if (this.mode === 'reset') {
        await this.auth.resetPassword(this.email);
        this.successMessage = 'Email de réinitialisation envoyé.';
        this.setMode('login');
        this.successMessage = 'Email de réinitialisation envoyé.';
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

  async loginWithGoogle(): Promise<void> {
    if (this.isBusy()) return;
    this.errorMessage = '';
    this.successMessage = '';
    this.setBusy('Connexion Google...');

    try {
      await this.auth.loginWithGoogle();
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
      case 'auth/email-already-in-use':
        return 'Un compte existe déjà avec cet email.';
      case 'auth/weak-password':
        return 'Le mot de passe doit contenir au moins 6 caractères.';
      case 'auth/popup-closed-by-user':
        return 'Connexion Google annulée.';
      case 'auth/popup-blocked':
        return 'Le navigateur a bloqué la fenêtre Google.';
      default:
        return 'Impossible de finaliser l’authentification.';
    }
  }
}
