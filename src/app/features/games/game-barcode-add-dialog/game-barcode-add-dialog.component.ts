import { Component, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { GamesService } from '../../../services/games.service';
import { GameData } from '../../../shared/model/game.model';
import { MaterialModule } from '../../../shared/material/material.module';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { GameDisplayComponent } from '../game-display/game-display.component';

@Component({
  selector: 'app-game-barcode-add-dialog',
  standalone: true,
  imports: [MaterialModule, GameDisplayComponent],
  templateUrl: './game-barcode-add-dialog.component.html',
  styleUrls: ['./game-barcode-add-dialog.component.scss'],
})
export class GameBarcodeAddDialogComponent {
  preview: GameData;
  saving = false;

  constructor(
    private games: GamesService,
    private notify: NotificationService,
    public dialogRef: MatDialogRef<GameBarcodeAddDialogComponent, GameData | null>,
    @Inject(MAT_DIALOG_DATA) data: { game: GameData }
  ) {
    this.preview = data.game;
  }

  async save() {
    this.saving = true;
    try {
      const saved = await this.games.importAndSave(this.preview);
      this.notify.success('Jeu ajoute avec succes !');
      this.dialogRef.close(saved);
    } catch (e) {
      this.notify.fromError(e, "Impossible d'ajouter le jeu");
    } finally {
      this.saving = false;
    }
  }
}
