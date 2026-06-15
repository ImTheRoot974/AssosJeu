import { Injectable, inject } from '@angular/core';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { AuthService } from '../../../auth/auth.service';

export interface AdminUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  disabled: boolean;
  admin: boolean;
  lastSignIn: string | null;
  createdAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class UsersAdminService {
  private functions = inject(Functions);
  private auth = inject(AuthService);

  /**
   * Crée le compte (Cloud Function, côté serveur) puis envoie l'email de
   * définition du mot de passe (1ère connexion) via Firebase Auth.
   */
  async createUser(email: string, displayName?: string, makeAdmin = false): Promise<void> {
    const call = httpsCallable<
      { email: string; displayName?: string; makeAdmin: boolean },
      { uid: string; email: string }
    >(this.functions, 'createUserAccount');
    await call({ email, displayName, makeAdmin });
    // Déclenche l'email "définir votre mot de passe".
    await this.auth.resetPassword(email);
  }

  /** Renvoie l'email de définition / réinitialisation du mot de passe. */
  resendPasswordEmail(email: string): Promise<void> {
    return this.auth.resetPassword(email);
  }

  async listUsers(): Promise<AdminUser[]> {
    const call = httpsCallable<void, { users: AdminUser[] }>(this.functions, 'listUserAccounts');
    const res = await call();
    return res.data.users;
  }

  async setAdmin(uid: string, admin: boolean): Promise<void> {
    const call = httpsCallable<{ uid: string; admin: boolean }, unknown>(this.functions, 'setAdmin');
    await call({ uid, admin });
  }

  async setDisabled(uid: string, disabled: boolean): Promise<void> {
    const call = httpsCallable<{ uid: string; disabled: boolean }, unknown>(
      this.functions,
      'setUserDisabled',
    );
    await call({ uid, disabled });
  }

  async deleteUser(uid: string): Promise<void> {
    const call = httpsCallable<{ uid: string }, unknown>(this.functions, 'deleteUserAccount');
    await call({ uid });
  }
}
