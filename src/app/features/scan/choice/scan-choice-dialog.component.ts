import { Component, Inject } from '@angular/core';
import { MaterialModule } from '../../../shared/material/material.module';
import { MatDialogRef } from '@angular/material/dialog';
import { ScanMode } from '../../../shared/model/scanMode.model';

@Component({
  selector: 'app-scan-choice-dialog',
  standalone: true,
  imports: [MaterialModule],
  template: `
    <h2 mat-dialog-title>Que souhaitez-vous faire ?</h2>
    <mat-dialog-content class="justify-items-center">
      <div class="row w-75 align-item-center">
        <button mat-stroked-button (click)="choose('add')" class="w-full">
          <mat-icon>library_add</mat-icon>&nbsp;Ajouter un jeu
        </button>
      </div>
      <div class="row mt-3 w-75">
        <button mat-stroked-button (click)="choose('return')" class="w-full">
          <mat-icon>assignment_return</mat-icon>&nbsp;Restituer un jeu
        </button>
      </div>
      <div class="row mt-3 w-75">
        <button mat-stroked-button (click)="choose('loan')" class="w-full">
          <mat-icon>person_add</mat-icon>&nbsp;Prêter un jeu
        </button>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Annuler</button>
    </mat-dialog-actions>
  `,
})
export class ScanChoiceDialogComponent {
  constructor(private dialogRef: MatDialogRef<ScanChoiceDialogComponent>) {}
  choose(mode: ScanMode) {
    this.dialogRef.close(mode);
  }
}
