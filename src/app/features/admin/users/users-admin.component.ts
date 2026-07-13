import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from '../../../shared/material/material.module';
import { OperationLoaderComponent } from '../../../shared/operation-loader/operation-loader.component';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { AdminUser, UsersAdminService } from './users-admin.service';

@Component({
  selector: 'app-users-admin',
  imports: [FormsModule, MaterialModule, OperationLoaderComponent],
  templateUrl: './users-admin.component.html',
  styleUrl: './users-admin.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersAdminComponent implements OnInit {
  private service = inject(UsersAdminService);
  private notify = inject(NotificationService);
  private confirm = inject(ConfirmDialogService);

  users = signal<AdminUser[]>([]);
  busy = signal(false);
  busyMessage = signal('Chargement...');

  // Formulaire de création
  newEmail = '';
  newDisplayName = '';
  newIsAdmin = false;

  ngOnInit(): void {
    void this.refresh();
  }

  get canCreate(): boolean {
    return !!this.newEmail.trim() && !this.busy();
  }

  async refresh(): Promise<void> {
    await this.run('Chargement...', async () => {
      this.users.set(await this.service.listUsers());
    });
  }

  async createUser(): Promise<void> {
    if (!this.canCreate) return;
    const email = this.newEmail.trim();
    await this.run('Création du compte...', async () => {
      const { emailError } = await this.service.createUser(
        email,
        this.newDisplayName.trim() || undefined,
        this.newIsAdmin,
      );
      if (emailError) {
        this.notify.warning(emailError);
      } else {
        this.notify.success(`Compte créé. Un email pour définir le mot de passe a été envoyé à ${email}.`);
      }
      this.newEmail = '';
      this.newDisplayName = '';
      this.newIsAdmin = false;
      this.users.set(await this.service.listUsers());
    });
  }

  async resendEmail(u: AdminUser): Promise<void> {
    if (!u.email) return;
    await this.run('Envoi de l’email...', async () => {
      await this.service.resendPasswordEmail(u.email!);
      this.notify.success(`Email envoyé à ${u.email}.`);
    });
  }

  async toggleAdmin(u: AdminUser): Promise<void> {
    await this.run('Mise à jour...', async () => {
      await this.service.setAdmin(u.uid, !u.admin);
      this.users.set(await this.service.listUsers());
    });
  }

  async toggleDisabled(u: AdminUser): Promise<void> {
    await this.run('Mise à jour...', async () => {
      await this.service.setDisabled(u.uid, !u.disabled);
      this.users.set(await this.service.listUsers());
    });
  }

  async deleteUser(u: AdminUser): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Supprimer ce compte ?',
      message: `Le compte ${u.email ?? u.uid} sera définitivement supprimé.`,
      confirmLabel: 'Supprimer',
      tone: 'danger',
    });
    if (!ok) return;
    await this.run('Suppression...', async () => {
      await this.service.deleteUser(u.uid);
      this.users.set(await this.service.listUsers());
    });
  }

  private async run(message: string, fn: () => Promise<void>): Promise<void> {
    this.busyMessage.set(message);
    this.busy.set(true);
    try {
      await fn();
    } catch (e) {
      this.notify.fromError(e, 'Opération impossible.');
    } finally {
      this.busy.set(false);
    }
  }
}
