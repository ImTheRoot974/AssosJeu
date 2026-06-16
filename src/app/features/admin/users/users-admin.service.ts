import { Injectable, inject } from '@angular/core';
import { Functions, httpsCallable } from '@angular/fire/functions';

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

  /** Crée le compte et envoie l'email de bienvenue (tout côté serveur). */
  async createUser(email: string, displayName?: string, makeAdmin = false): Promise<{ emailError?: string }> {
    const call = httpsCallable<
      { email: string; displayName?: string; makeAdmin: boolean },
      { uid: string; email: string; emailError: string | null }
    >(this.functions, 'createUserAccount');
    const res = await call({ email, displayName, makeAdmin });
    return { emailError: res.data.emailError ?? undefined };
  }

  /** Renvoie l'email de définition / réinitialisation du mot de passe. */
  async resendPasswordEmail(email: string): Promise<void> {
    const call = httpsCallable<{ email: string }, { ok: boolean }>(
      this.functions,
      'resendWelcomeEmail',
    );
    await call({ email });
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
