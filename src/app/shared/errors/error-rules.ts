import { InjectionToken } from '@angular/core';
import { SnackKind } from '../snackbar/snackbar.component';

export interface ErrorRule {
  /** Retourne true si la règle matche l'erreur */
  test: (err: unknown) => boolean;
  /** Type de snackbar à afficher */
  kind: SnackKind; // 'success' | 'info' | 'warning' | 'error'
  /** Message à afficher (sinon on prend err.message) */
  toMessage?: (err: unknown) => string;
}

export const ERROR_RULES = new InjectionToken<ErrorRule[]>('ERROR_RULES');
