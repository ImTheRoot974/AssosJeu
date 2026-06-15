import { Component, Inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from '../../../shared/material/material.module';

type LoanDialogResult = { friendName: string; dueDate: string };
type LoanDialogData = {
  title?: string;
  mode?: 'loan' | 'extend';
  friendName?: string;
  dueDate?: unknown;
};

@Component({
  selector: 'app-loan-dialog',
  imports: [FormsModule, MaterialModule],
  templateUrl: './loan-dialog.component.html',
})
export class LoanDialogComponent {
  friendName = '';
  dueDate?: Date;
  /** Minimum selectable date = demain (dueDate doit être > now côté Firestore rules) */
  readonly minDate: Date;
  isSaving = signal(false);

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: LoanDialogData,
    private dialogRef: MatDialogRef<LoanDialogComponent, LoanDialogResult | false>,
  ) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    this.minDate = tomorrow;

    this.friendName = data.friendName ?? '';
    this.dueDate = this.toDate(data.dueDate) ?? undefined;
  }

  get isExtendMode(): boolean {
    return this.data.mode === 'extend';
  }

  get dialogTitle(): string {
    return this.isExtendMode ? 'Prolonger le prêt' : 'Prêter le jeu';
  }

  cancel() {
    this.dialogRef.close(false);
  }

  save() {
    if (!this.dueDate) return;
    const friendName = (this.friendName || 'Ami').trim();
    // On envoie la date à midi pour être sûr d'être > request.time côté Firestore
    const d = new Date(this.dueDate);
    d.setHours(12, 0, 0, 0);
    this.dialogRef.close({ friendName, dueDate: d.toISOString() });
  }

  private toDate(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (
      typeof value === 'object' &&
      'toDate' in value &&
      typeof (value as any).toDate === 'function'
    ) {
      return (value as any).toDate();
    }
    return null;
  }
}
