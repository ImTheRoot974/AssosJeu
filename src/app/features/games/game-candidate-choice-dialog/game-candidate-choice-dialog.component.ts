import { Component, Inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { GameCandidate, GamesService } from '../../../services/games.service';
import { MaterialModule } from '../../../shared/material/material.module';

export type GameCandidateChoiceResult =
  | { candidate: GameCandidate }
  | { useFallback: true };

@Component({
  selector: 'app-game-candidate-choice-dialog',
  standalone: true,
  imports: [FormsModule, MaterialModule],
  templateUrl: './game-candidate-choice-dialog.component.html',
  styleUrls: ['./game-candidate-choice-dialog.component.scss'],
})
export class GameCandidateChoiceDialogComponent {
  candidates: GameCandidate[];
  searchText: string;
  allowFallback: boolean;
  loading = false;

  constructor(
    private games: GamesService,
    public dialogRef: MatDialogRef<
      GameCandidateChoiceDialogComponent,
      GameCandidateChoiceResult | undefined
    >,
    @Inject(MAT_DIALOG_DATA) data: { candidates: GameCandidate[]; query?: string; allowFallback?: boolean }
  ) {
    this.candidates = data.candidates ?? [];
    this.searchText = data.query ?? '';
    this.allowFallback = data.allowFallback ?? true;
  }

  choose(candidate: GameCandidate) {
    this.dialogRef.close({ candidate });
  }

  useFallback() {
    this.dialogRef.close({ useFallback: true });
  }

  async search() {
    const query = this.searchText.trim();
    if (!query) return;

    this.loading = true;
    try {
      this.candidates = await this.games.searchCandidates(query);
    } finally {
      this.loading = false;
    }
  }
}
