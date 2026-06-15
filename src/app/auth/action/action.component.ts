import { ChangeDetectionStrategy, Component, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../auth.service';
import { MaterialModule } from '../../shared/material/material.module';
import { OperationLoaderComponent } from '../../shared/operation-loader/operation-loader.component';

/**
 * Page d'action Firebase (/auth/action).
 *
 * Firebase envoie un email contenant un lien vers cette page avec les query
 * params `mode` et `oobCode`. On configure l'URL d'action dans la console
 * (Authentication → Templates → "Personnaliser l'URL d'action") pour qu'elle
 * pointe ici.
 *
 * On gère `resetPassword`, qui couvre à la fois :
 *  - la 1ère connexion (l'admin crée le compte → email "définir le mot de passe")
 *  - le « mot de passe oublié »
 */
@Component({
  selector: 'app-auth-action',
  imports: [FormsModule, MaterialModule, OperationLoaderComponent],
  templateUrl: './action.component.html',
  styleUrl: './action.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActionComponent implements OnInit {
  state = signal<'loading' | 'form' | 'done' | 'error' | 'unsupported'>('loading');
  email = signal('');
  password = '';
  confirmPassword = '';
  showPassword = false;
  errorMessage = signal('');
  isBusy = signal(false);

  private oobCode = '';

  constructor(
    private auth: AuthService,
    private route: ActivatedRoute,
    private router: Router,
  ) {}

  async ngOnInit(): Promise<void> {
    const params = this.route.snapshot.queryParamMap;
    const mode = params.get('mode');
    this.oobCode = params.get('oobCode') ?? '';

    if (mode !== 'resetPassword' || !this.oobCode) {
      this.state.set('unsupported');
      return;
    }

    try {
      const email = await this.auth.verifyResetCode(this.oobCode);
      this.email.set(email);
      this.state.set('form');
    } catch {
      this.errorMessage.set('Ce lien est invalide ou a expiré. Demande un nouveau lien.');
      this.state.set('error');
    }
  }

  get canSubmit(): boolean {
    return this.password.length >= 8 && this.password === this.confirmPassword && !this.isBusy();
  }

  async submit(): Promise<void> {
    if (!this.canSubmit) return;
    this.isBusy.set(true);
    this.errorMessage.set('');
    try {
      await this.auth.confirmReset(this.oobCode, this.password);
      this.state.set('done');
    } catch {
      this.errorMessage.set('Impossible de définir le mot de passe. Le lien a peut-être expiré.');
      this.state.set('error');
    } finally {
      this.isBusy.set(false);
    }
  }

  goToLogin(): void {
    this.router.navigateByUrl('/login');
  }
}
