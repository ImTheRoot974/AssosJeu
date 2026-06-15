import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { Router } from '@angular/router';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameData } from '../../../shared/model/game.model';
import { ActiveLoanSummary } from '../../../services/loans.service';

@Component({
  selector: 'app-game-card',
  imports: [MaterialModule],
  templateUrl: './game-card.component.html',
  styleUrls: ['./game-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameCardComponent {
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressTriggered = false;

  @Input() game!: GameData;
  @Input() showImage = true;
  @Input() loan: ActiveLoanSummary | null = null;
  @Input() readOnly = false;
  @Input() friendUid: string | null = null;
  @Output() actionsRequested = new EventEmitter<GameData>();
  constructor(private router: Router) {}

  get mainImage(): string | null {
    if (this.isHttpImage(this.game?.coverUrl)) return this.game.coverUrl;
    return this.game?.images?.find((image) => this.isHttpImage(image)) ?? null;
  }

  get playersLabel(): string {
    const min = this.game.playersMin ?? '?';
    const max = this.game.playersMax ?? '?';
    return `${min}-${max}`;
  }

  get yearLabel(): string {
    return this.game.year ? String(this.game.year) : 'Année ?';
  }

  get timeLabel(): string {
    return this.game.playtime || 'Durée ?';
  }

  get statusLabel(): string {
    if (!this.loan) {
      return 'Disponible';
    }

    return this.isLate ? 'En retard' : 'Prêté';
  }

  get isLate(): boolean {
    const dueDate = this.toDate(this.loan?.dueDate);
    if (!dueDate) {
      return false;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return dueDate < today;
  }

  onPointerDown(): void {
    if (this.readOnly) return;
    this.clearLongPressTimer();
    this.longPressTriggered = false;
    this.longPressTimer = setTimeout(() => {
      this.longPressTriggered = true;
      this.actionsRequested.emit(this.game);
    }, 480);
  }

  onPointerUp(): void {
    this.clearLongPressTimer();
  }

  onPointerLeave(): void {
    this.clearLongPressTimer();
  }

  onCardClick(event: MouseEvent): void {
    if (this.longPressTriggered) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    this.open();
  }

  suppressContextMenu(event: Event): void {
    event.preventDefault();
  }

  open(): void {
    if (this.readOnly && !this.friendUid) return;
    if (this.friendUid) {
      this.router.navigate(['/friends', this.friendUid, 'games', this.game.id]);
    } else {
      this.router.navigate(['/games', this.game.id]);
    }
  }

  private clearLongPressTimer(): void {
    if (!this.longPressTimer) {
      return;
    }

    clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }

  private isHttpImage(image?: string | null): image is string {
    return !!image?.trim() && /^https?:\/\//i.test(image.trim());
  }

  private toDate(value: unknown): Date | null {
    if (!value) {
      return null;
    }

    if (value instanceof Date) {
      return value;
    }

    if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
      return value.toDate();
    }

    return null;
  }
}
