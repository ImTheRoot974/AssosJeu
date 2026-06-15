import { Component, Inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

import { ActiveLoanSummary } from '../../services/loans.service';
import { MaterialModule } from '../../shared/material/material.module';
import { GameData } from '../../shared/model/game.model';

export type LibraryGameChoiceMode = 'loan' | 'return';

export type LibraryGameChoiceData = {
  mode: LibraryGameChoiceMode;
  games: GameData[];
  loans: ActiveLoanSummary[];
};

@Component({
  selector: 'app-library-game-choice-dialog',
  standalone: true,
  imports: [FormsModule, MaterialModule],
  template: `
    <h2 mat-dialog-title>{{ title }}</h2>
    <mat-dialog-content class="library-choice">
      <mat-form-field appearance="outline" class="library-search-field">
        <mat-label>Rechercher dans mes jeux</mat-label>
        <input matInput [(ngModel)]="query" autocomplete="off" />
        <mat-icon matSuffix>search</mat-icon>
      </mat-form-field>

      @if (filteredGames.length) {
        <div class="game-list">
          @for (game of filteredGames; track game.id) {
            <button type="button" class="game-row" (click)="choose(game)">
              @if (mainImage(game)) {
                <img [src]="mainImage(game)!" alt="" />
              } @else {
                <span><mat-icon>casino</mat-icon></span>
              }
              <span>
                <strong>{{ game.title || 'Sans titre' }}</strong>
                <small>{{ meta(game) }}</small>
              </span>
            </button>
          }
        </div>
      } @else {
        <p class="empty">{{ emptyLabel }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="dialogRef.close()">Annuler</button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      .library-choice {
        display: grid;
        gap: 0.75rem;
        width: min(520px, 86vw);
        padding-top: 0.35rem;
      }

      .library-search-field {
        width: 100%;
        margin-top: 0.25rem;
      }

      :host ::ng-deep .library-search-field .mdc-notched-outline__notch {
        overflow: visible;
      }

      .game-list {
        display: grid;
        gap: 0.45rem;
        max-height: min(56vh, 420px);
        overflow: auto;
      }

      .game-row {
        display: grid;
        grid-template-columns: 52px minmax(0, 1fr);
        gap: 0.65rem;
        align-items: center;
        width: 100%;
        border: 1px solid rgba(0, 0, 0, 0.08);
        border-radius: 8px;
        background: #fff;
        padding: 0.45rem;
        text-align: left;
        cursor: pointer;
      }

      .game-row img,
      .game-row > span:first-child {
        width: 52px;
        height: 52px;
        border-radius: 7px;
      }

      .game-row img {
        object-fit: cover;
      }

      .game-row > span:first-child {
        display: grid;
        place-items: center;
        background: #eef1f5;
        color: rgba(0, 0, 0, 0.5);
      }

      .game-row span {
        min-width: 0;
      }

      .game-row strong,
      .game-row small {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .game-row small,
      .empty {
        color: rgba(0, 0, 0, 0.62);
      }
    `,
  ],
})
export class LibraryGameChoiceDialogComponent {
  query = '';

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: LibraryGameChoiceData,
    public dialogRef: MatDialogRef<LibraryGameChoiceDialogComponent, GameData>,
  ) {}

  get title(): string {
    return this.data.mode === 'return' ? 'Restituer un jeu' : 'Preter un jeu';
  }

  get emptyLabel(): string {
    return this.data.mode === 'return'
      ? 'Aucun jeu en pret ne correspond a cette recherche.'
      : 'Aucun jeu disponible ne correspond a cette recherche.';
  }

  get filteredGames(): GameData[] {
    const query = this.normalize(this.query);
    const loanedIds = new Set(this.data.loans.map((loan) => loan.gameId));
    return this.data.games
      .filter((game) =>
        this.data.mode === 'return' ? loanedIds.has(game.id) : !loanedIds.has(game.id),
      )
      .filter((game) => {
        if (!query) return true;
        return (
          this.normalize(game.title).includes(query) ||
          this.normalize(game.ean).includes(query) ||
          this.normalize((game.publishers ?? []).join(' ')).includes(query)
        );
      })
      .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'fr', { sensitivity: 'base' }));
  }

  choose(game: GameData): void {
    this.dialogRef.close(game);
  }

  mainImage(game: GameData): string | null {
    if (this.isHttpImage(game.coverUrl)) return game.coverUrl;
    return game.images?.find((image) => this.isHttpImage(image)) ?? null;
  }

  meta(game: GameData): string {
    const players =
      game.playersMin || game.playersMax
        ? `${game.playersMin ?? '?'}-${game.playersMax ?? '?'} joueurs`
        : '';
    return [game.year, players, game.playtime].filter(Boolean).join(' · ');
  }

  private normalize(value?: string | null): string {
    return (value ?? '')
      .toString()
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .trim();
  }

  private isHttpImage(value?: string | null): value is string {
    return !!value?.trim() && /^https?:\/\//i.test(value.trim());
  }
}
