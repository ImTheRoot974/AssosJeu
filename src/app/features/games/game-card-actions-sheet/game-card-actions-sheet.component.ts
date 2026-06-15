import { Component, Inject, inject } from '@angular/core';
import { MAT_BOTTOM_SHEET_DATA, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameData } from '../../../shared/model/game.model';
import { ActiveLoanSummary } from '../../../services/loans.service';
import { ConnectivityService } from '../../../core/connectivity.service';

export type GameCardSheetAction = 'loan' | 'return' | 'details';

export type GameCardActionsSheetData = {
  game: GameData;
  loan: ActiveLoanSummary | null;
};

@Component({
  selector: 'app-game-card-actions-sheet',
  imports: [MaterialModule],
  templateUrl: './game-card-actions-sheet.component.html',
  styleUrls: ['./game-card-actions-sheet.component.scss'],
})
export class GameCardActionsSheetComponent {
  readonly connectivity = inject(ConnectivityService);

  constructor(
    @Inject(MAT_BOTTOM_SHEET_DATA) public data: GameCardActionsSheetData,
    private sheetRef: MatBottomSheetRef<GameCardActionsSheetComponent, GameCardSheetAction>,
  ) {}

  get game(): GameData {
    return this.data.game;
  }

  get loan(): ActiveLoanSummary | null {
    return this.data.loan;
  }

  get mainImage(): string | null {
    if (this.game.coverUrl && /^https?:\/\//i.test(this.game.coverUrl.trim())) {
      return this.game.coverUrl;
    }
    return this.game.images?.find((image) => /^https?:\/\//i.test(image.trim())) ?? null;
  }

  get playersLabel(): string {
    const min = this.game.playersMin ?? '?';
    const max = this.game.playersMax ?? '?';
    return `${min}-${max}`;
  }

  get timeLabel(): string {
    return this.game.playtime || 'Durée ?';
  }

  get yearLabel(): string {
    return this.game.year ? String(this.game.year) : 'Année ?';
  }

  get isLate(): boolean {
    const dueDate = this.toDate(this.loan?.dueDate);
    if (!dueDate) return false;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return dueDate < today;
  }

  get statusLabel(): string {
    if (!this.loan) return 'Disponible';
    return this.isLate ? 'En retard' : 'Prêté';
  }

  get statusIcon(): string {
    if (!this.loan) return 'check_circle';
    return this.isLate ? 'warning' : 'assignment_return';
  }

  get loanLine(): string {
    if (!this.loan) return '';
    return `Prêté à ${this.loan.friendName || 'quelqu’un'}`;
  }

  get dueLine(): string | null {
    if (!this.loan) return null;

    const dueDate = this.toDate(this.loan.dueDate);
    if (!dueDate) return 'Retour prévu : date inconnue';

    const label = new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(dueDate);
    return `Retour prévu : ${label}`;
  }

  choose(action: GameCardSheetAction): void {
    this.sheetRef.dismiss(action);
  }

  private toDate(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
      return value.toDate();
    }
    return null;
  }
}
