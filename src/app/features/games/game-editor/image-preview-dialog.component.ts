import { Component, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { MaterialModule } from '../../../shared/material/material.module';

@Component({
  selector: 'app-image-preview-dialog',
  standalone: true,
  imports: [MaterialModule],
  template: `
    <h2 mat-dialog-title>Aperçu de l'image</h2>
    <mat-dialog-content class="content">
      <img [src]="data.url" alt="Aperçu de l'image du jeu" />
      <a [href]="data.url" target="_blank" rel="noopener" class="url">{{ data.url }}</a>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="dialogRef.close()">Fermer</button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      .content {
        display: grid;
        gap: 0.75rem;
        width: min(720px, 86vw);
      }

      img {
        max-width: 100%;
        max-height: 68vh;
        object-fit: contain;
        border-radius: 8px;
      }

      .url {
        overflow-wrap: anywhere;
        font-size: 0.85rem;
      }
    `,
  ],
})
export class ImagePreviewDialogComponent {
  constructor(
    public dialogRef: MatDialogRef<ImagePreviewDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { url: string }
  ) {}
}
