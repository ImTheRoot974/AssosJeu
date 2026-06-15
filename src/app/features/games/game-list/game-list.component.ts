import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  HostListener,
  OnInit,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Auth } from '@angular/fire/auth';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { MatBottomSheet, MatBottomSheetModule } from '@angular/material/bottom-sheet';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { GamesService } from '../../../services/games.service';
import { ActiveLoanSummary, LoansService } from '../../../services/loans.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameData } from '../../../shared/model/game.model';
import { OperationLoaderComponent } from '../../../shared/operation-loader/operation-loader.component';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { LoanDialogComponent } from '../../loans/loan-dialog/loan-dialog.component';
import { GameCardComponent } from '../game-card/game-card.component';
import type { GameCardSheetAction } from '../game-card-actions-sheet/game-card-actions-sheet.component';

type SortMode = 'title' | 'yearDesc' | 'yearAsc' | 'players';

@Component({
  selector: 'app-game-list',
  imports: [
    FormsModule,
    ScrollingModule,
    MatBottomSheetModule,
    MaterialModule,
    GameCardComponent,
    OperationLoaderComponent,
  ],
  templateUrl: './game-list.component.html',
  styleUrls: ['./game-list.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameListComponent implements OnInit {
  private readonly showImagesStorageKey = 'ludobox.games.showImages';
  readonly pullThreshold = 72;
  private pullStartY: number | null = null;
  private pulling = false;

  loading = true;
  refreshing = false;
  actionBusy = false;
  actionBusyMessage = 'Action en cours...';
  pullDistance = 0;
  games: GameData[] = [];
  filteredGames: GameData[] = [];
  query = '';
  sortMode: SortMode = 'title';
  showImages = true;
  showFilters = false;
  onlyWithImages = false;
  playersFilter: number | null = null;
  virtualColumns = 1;
  loanByGameId = new Map<string, ActiveLoanSummary>();

  @ViewChild(CdkVirtualScrollViewport) private viewport?: CdkVirtualScrollViewport;

  constructor(
    private gamesSvc: GamesService,
    private loansSvc: LoansService,
    private auth: Auth,
    private dialog: MatDialog,
    private notify: NotificationService,
    private bottomSheet: MatBottomSheet,
    private router: Router,
    private confirmDialog: ConfirmDialogService,
    private cdr: ChangeDetectorRef,
  ) {}

  async ngOnInit() {
    const savedShowImages = localStorage.getItem(this.showImagesStorageKey);
    if (savedShowImages != null) {
      this.showImages = savedShowImages === 'true';
    }

    await this.loadGames();
    this.updateVirtualLayout();
  }

  @HostListener('window:resize')
  onResize(): void {
    this.updateVirtualLayout();
  }

  private computeFilteredGames(): GameData[] {
    const query = this.normalize(this.query);
    const players = this.playersFilter;

    return this.games
      .filter((game) => {
        const title = this.normalize(game.title);
        const authors = this.normalize(
          [...(game.authors ?? []), ...(game.designers ?? [])].join(' '),
        );
        const publishers = this.normalize((game.publishers ?? []).join(' '));
        const ean = this.normalize(game.ean);
        const matchesQuery =
          !query ||
          title.includes(query) ||
          authors.includes(query) ||
          publishers.includes(query) ||
          ean.includes(query);

        const hasImage = this.hasUsableImage(game);
        const matchesImage = !this.onlyWithImages || hasImage;
        const matchesPlayers =
          players == null ||
          ((game.playersMin ?? Number.MIN_SAFE_INTEGER) <= players &&
            (game.playersMax ?? Number.MAX_SAFE_INTEGER) >= players);

        return matchesQuery && matchesImage && matchesPlayers;
      })
      .sort((a, b) => this.compareGames(a, b));
  }

  updateFilteredGames(): void {
    this.filteredGames = this.computeFilteredGames();
    this.cdr.markForCheck();
  }

  get activeFiltersCount(): number {
    return (
      Number(!!this.query.trim()) + Number(this.onlyWithImages) + Number(this.playersFilter != null)
    );
  }

  get virtualRows(): GameData[][] {
    const rows: GameData[][] = [];
    const columns = Math.max(1, this.virtualColumns);
    const games = this.filteredGames;

    for (let index = 0; index < games.length; index += columns) {
      rows.push(games.slice(index, index + columns));
    }

    return rows;
  }

  get virtualItemSize(): number {
    if (!this.showImages) {
      return this.virtualColumns === 1 ? 80 : 76;
    }

    return this.virtualColumns === 1 ? 314 : 228;
  }

  get virtualGridColumns(): string {
    return `repeat(${this.virtualColumns}, minmax(0, 1fr))`;
  }

  get pullIndicatorHeight(): number {
    return this.refreshing ? 54 : this.pullDistance;
  }

  get pullIndicatorLabel(): string {
    if (this.refreshing) {
      return 'Actualisation...';
    }

    return this.pullDistance >= this.pullThreshold
      ? 'Relacher pour actualiser'
      : 'Tirer pour actualiser';
  }

  clearFilters(): void {
    this.query = '';
    this.onlyWithImages = false;
    this.playersFilter = null;
    this.updateFilteredGames();
  }

  toggleImages(): void {
    this.showImages = !this.showImages;
    localStorage.setItem(this.showImagesStorageKey, String(this.showImages));
    this.updateVirtualLayout();
  }

  toggleFilters(): void {
    this.showFilters = !this.showFilters;
    this.cdr.markForCheck();
  }

  async refreshGames(): Promise<void> {
    if (this.loading || this.refreshing) {
      return;
    }

    this.refreshing = true;
    try {
      this.games = await this.gamesSvc.mine(true);
      await this.loadLoanSummaries();
      this.updateFilteredGames();
    } finally {
      this.refreshing = false;
      this.resetPull();
      this.cdr.markForCheck();
    }
  }

  onPullStart(event: TouchEvent): void {
    const container = event.currentTarget as HTMLElement | null;
    if (!container || container.scrollTop > 0 || this.loading || this.refreshing) {
      return;
    }

    this.pullStartY = event.touches[0]?.clientY ?? null;
    this.pulling = this.pullStartY != null;
  }

  onPullMove(event: TouchEvent): void {
    const container = event.currentTarget as HTMLElement | null;
    const currentY = event.touches[0]?.clientY;
    if (!this.pulling || this.pullStartY == null || currentY == null || !container) {
      return;
    }

    if (container.scrollTop > 0) {
      this.resetPull();
      return;
    }

    const distance = currentY - this.pullStartY;
    if (distance <= 0) {
      this.pullDistance = 0;
      return;
    }

    event.preventDefault();
    this.pullDistance = Math.min(112, Math.round(distance * 0.55));
    this.cdr.markForCheck();
  }

  onPullEnd(): void {
    if (!this.pulling) {
      return;
    }

    const shouldRefresh = this.pullDistance >= this.pullThreshold;
    this.pulling = false;
    this.pullStartY = null;

    if (shouldRefresh) {
      void this.refreshGames();
      return;
    }

    this.resetPull();
  }

  resetPull(): void {
    this.pulling = false;
    this.pullStartY = null;
    this.pullDistance = 0;
    this.cdr.markForCheck();
  }

  trackRow(_index: number, row: GameData[]): string {
    return row.map((game) => game.id).join('|');
  }

  trackGame(_index: number, game: GameData): string {
    return game.id;
  }

  loanFor(game: GameData): ActiveLoanSummary | null {
    return this.loanByGameId.get(game.id) ?? null;
  }

  async openQuickActions(game: GameData): Promise<void> {
    if (this.actionBusy) return;

    const { GameCardActionsSheetComponent } =
      await import('../game-card-actions-sheet/game-card-actions-sheet.component');
    const ref = this.bottomSheet.open<
      InstanceType<typeof GameCardActionsSheetComponent>,
      { game: GameData; loan: ActiveLoanSummary | null },
      GameCardSheetAction
    >(GameCardActionsSheetComponent, {
      data: { game, loan: this.loanFor(game) },
      panelClass: 'game-actions-sheet-panel',
    });

    const action = await firstValueFrom(ref.afterDismissed());
    if (!action) {
      return;
    }

    if (action === 'loan') {
      await this.quickLoan(game);
      return;
    }

    if (action === 'return') {
      await this.quickReturn(game);
      return;
    }

    await this.router.navigate(['/games', game.id]);
  }

  async quickLoan(game: GameData): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.notify.error('Utilisateur non authentifie');
      return;
    }

    const ref = this.dialog.open(LoanDialogComponent, {
      height: '325px',
      width: '340px',
      data: { title: game.title, ownerUid },
      autoFocus: false,
      restoreFocus: false,
    });

    const result = await firstValueFrom(ref.afterClosed());
    if (!result) {
      return;
    }

    this.setActionBusy('Creation du pret...');
    try {
      const { friendName, dueDate } = result;
      await this.loansSvc.loanByGameId(game.id, ownerUid, friendName, new Date(dueDate));
      await this.loadLoanSummaries();
      this.updateFilteredGames();
      this.viewport?.checkViewportSize();
      this.notify.success('Pret cree avec succes');
    } catch (e) {
      this.notify.fromError(e, 'Impossible de creer le pret');
    } finally {
      this.actionBusy = false;
      this.cdr.markForCheck();
    }
  }

  async quickReturn(game: GameData): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.notify.error('Utilisateur non authentifie');
      return;
    }

    const loan = this.loanFor(game);
    const ok = await this.confirmDialog.confirm({
      title: 'Confirmer la restitution',
      message: loan?.friendName
        ? `Restituer "${game.title ?? 'ce jeu'}" prete a ${loan.friendName} ?`
        : `Restituer "${game.title ?? 'ce jeu'}" maintenant ?`,
      confirmLabel: 'Restituer',
      cancelLabel: 'Annuler',
      icon: 'assignment_turned_in',
    });
    if (!ok) {
      return;
    }

    this.setActionBusy('Restitution en cours...');
    try {
      await this.loansSvc.returnByGame(ownerUid, game.id);
      await this.loadLoanSummaries();
      this.updateFilteredGames();
      this.viewport?.checkViewportSize();
      this.notify.success('Restitution enregistree');
    } catch (e) {
      this.notify.fromError(e, 'Erreur lors de la restitution');
    } finally {
      this.actionBusy = false;
      this.cdr.markForCheck();
    }
  }

  private setActionBusy(message: string): void {
    this.actionBusyMessage = message;
    this.actionBusy = true;
  }

  private async loadGames(): Promise<void> {
    this.loading = true;
    this.cdr.markForCheck();
    try {
      this.games = await this.gamesSvc.mine();
      await this.loadLoanSummaries();
      this.updateFilteredGames();
    } finally {
      this.loading = false;
      this.cdr.markForCheck();
    }
  }

  private async loadLoanSummaries(): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.loanByGameId = new Map();
      return;
    }

    const loans = await this.loansSvc.activeLoansByOwner(ownerUid);
    this.loanByGameId = new Map(loans.map((loan) => [loan.gameId, loan]));
  }

  private updateVirtualLayout(): void {
    const width = window.innerWidth >= 992 ? window.innerWidth / 2 : window.innerWidth;
    const minCardWidth = this.showImages ? 164 : 176;
    const availableWidth = Math.max(0, width - 32);
    const columns = Math.max(1, Math.floor(availableWidth / minCardWidth));

    this.virtualColumns = Math.min(columns, 5);
    setTimeout(() => this.viewport?.checkViewportSize());
  }

  private hasUsableImage(game: GameData): boolean {
    return !!game.images?.some((image) => this.isHttpImage(image));
  }

  private isHttpImage(image?: string | null): boolean {
    return !!image?.trim() && /^https?:\/\//i.test(image.trim());
  }

  private compareGames(a: GameData, b: GameData): number {
    switch (this.sortMode) {
      case 'yearDesc':
        return (b.year ?? 0) - (a.year ?? 0) || this.byTitle(a, b);
      case 'yearAsc':
        return (a.year ?? 9999) - (b.year ?? 9999) || this.byTitle(a, b);
      case 'players':
        return (a.playersMin ?? 99) - (b.playersMin ?? 99) || this.byTitle(a, b);
      case 'title':
      default:
        return this.byTitle(a, b);
    }
  }

  private byTitle(a: GameData, b: GameData): number {
    return (a.title ?? '').localeCompare(b.title ?? '', 'fr', { sensitivity: 'base' });
  }

  private normalize(value?: string | null): string {
    return (value ?? '')
      .toString()
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .trim();
  }
}
