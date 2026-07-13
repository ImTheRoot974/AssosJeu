import { Injectable, inject, Optional, Inject } from '@angular/core';
import { MatSnackBar, MatSnackBarConfig } from '@angular/material/snack-bar';
import { SnackbarComponent, SnackKind } from './snackbar.component';
import { ERROR_RULES, ErrorRule } from '../errors/error-rules';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private snack = inject(MatSnackBar);
  // multi:true → l'injection produit un tableau de tableaux (aplati au besoin).
  constructor(@Optional() @Inject(ERROR_RULES) private rules: ErrorRule[][] | null) {}

  private open(message: string, kind: SnackKind, cfg?: MatSnackBarConfig) {
    return this.snack.openFromComponent(SnackbarComponent, {
      data: { message, kind },
      panelClass: [`snack-${kind}`],
      duration: cfg?.duration ?? (kind === 'error' ? 6000 : 3500),
      horizontalPosition: 'center',
      verticalPosition: 'bottom',
      ...cfg,
    });
  }

  success(m: string, cfg?: MatSnackBarConfig) {
    return this.open(m, 'success', cfg);
  }
  info(m: string, cfg?: MatSnackBarConfig) {
    return this.open(m, 'info', cfg);
  }
  warning(m: string, cfg?: MatSnackBarConfig) {
    return this.open(m, 'warning', cfg);
  }
  error(m: string, cfg?: MatSnackBarConfig) {
    return this.open(m, 'error', cfg);
  }

  fromError(e: unknown, fallback = 'Une erreur est survenue') {
    const flatRules = (this.rules ?? []).flat();
    const rule = flatRules.find((r) => r.test(e));
    const msg =
      rule?.toMessage?.(e) ??
      (typeof (e as any)?.message === 'string' ? (e as any).message : fallback);

    return rule ? this.open(msg, rule.kind) : this.error(msg);
  }
}
