import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from '../material/material.module';

export type ConfirmDialogTone = 'primary' | 'danger';

export type ConfirmDialogData = {
  title: string;
  message?: string;
  details?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  icon?: string;
  tone?: ConfirmDialogTone;
};

@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  imports: [MaterialModule],
  templateUrl: './confirm-dialog.component.html',
  styleUrl: './confirm-dialog.component.scss',
})
export class ConfirmDialogComponent {
  private dialogRef = inject(MatDialogRef<ConfirmDialogComponent, boolean>);
  data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);

  get icon(): string {
    return this.data.icon ?? (this.data.tone === 'danger' ? 'warning' : 'help');
  }

  close(value: boolean): void {
    this.dialogRef.close(value);
  }
}
