import { Component, Inject } from '@angular/core';
import { MAT_SNACK_BAR_DATA, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatIconModule } from '@angular/material/icon';

export type SnackKind = 'success' | 'info' | 'warning' | 'error';

export interface SnackbarData {
  message: string;
  kind?: SnackKind;
  action?: string;
}

@Component({
  standalone: true,
  selector: 'app-snackbar',
  imports: [MatSnackBarModule, MatIconModule],
  template: `
    <div class="snack-wrap">
      <mat-icon class="snack-icon">{{ icon }}</mat-icon>
      <div class="snack-text">{{ data.message }}</div>
    </div>
  `,
  styles: [
    `
      .snack-wrap {
        display: flex;
        align-items: center;
        gap: 0.75rem;
      }
      .snack-icon {
        font-variation-settings: 'FILL' 1;
      }
      .snack-text {
        line-height: 1.2;
      }
    `,
  ],
})
export class SnackbarComponent {
  icon = 'info';
  constructor(@Inject(MAT_SNACK_BAR_DATA) public data: SnackbarData) {
    this.icon = (
      {
        success: 'check_circle',
        info: 'info',
        warning: 'warning',
        error: 'error',
      } as Record<SnackKind, string>
    )[data.kind ?? 'info'];
  }
}
