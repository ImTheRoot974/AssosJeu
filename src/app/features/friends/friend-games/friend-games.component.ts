import { Component, HostListener, OnInit, ViewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameCardComponent } from '../../games/game-card/game-card.component';
import { OperationLoaderComponent } from '../../../shared/operation-loader/operation-loader.component';
import { GameData } from '../../../shared/model/game.model';
import { GamesService } from '../../../services/games.service';
import { ActiveLoanSummary, LoansService } from '../../../services/loans.service';
import { FriendProfile, SocialService } from '../../../services/social.service';
import { NotificationService } from '../../../shared/snackbar/notification.service';

type SortMode = 'title' | 'yearDesc' | 'yearAsc' | 'players';

@Component({
  selector: 'app-friend-games',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    ScrollingModule,
    MaterialModule,
    GameCardComponent,
    OperationLoaderComponent,
  ],
  templateUrl: './friend-games.component.html',
  styleUrl: './friend-games.component.scss',
})
export class FriendGamesComponent implements OnInit {
  private readonly showImagesStorageKey = 'ludobox.friendGames.showImages';

  @ViewChild(CdkVirtualScrollViewport) private viewport?: CdkVirtualScrollViewport;

  friendUid = '';
  friend: FriendProfile | null = null;
  loading = true;
  games: GameData[] = [];
  query = '';
  sortMode: SortMode = 'title';
  showImages = true;
  showFilters = false;
  onlyAvailable = false;
  virtualColumns = 1;
  loanByGameId = new Map<string, ActiveLoanSummary>();

  constructor(
    private route: ActivatedRoute,
    private gamesSvc: GamesService,
    private loansSvc: LoansService,
    private socialSvc: SocialService,
    private notify: NotificationService
  ) {}

  async ngOnInit(): Promise<void> {
    this.friendUid = this.route.snapshot.paramMap.get('uid') ?? '';
    const savedShowImages = localStorage.getItem(this.showImagesStorageKey);
    if (savedShowImages != null) {
      this.showImages = savedShowImages === 'true';
    }

    await this.load();
    this.updateVirtualLayout();
  }

  @HostListener('window:resize')
  onResize(): void {
    this.updateVirtualLayout();
  }

  get friendName(): string {
    return this.friend?.displayName || this.friend?.email?.split('@')[0] || 'Ami LudoBox';
  }

  get filteredGames(): GameData[] {
    const query = this.normalize(this.query);

    return this.games
      .filter((game) => {
        const title = this.normalize(game.title);
        const authors = this.normalize([...(game.authors ?? []), ...(game.designers ?? [])].join(' '));
        const publishers = this.normalize((game.publishers ?? []).join(' '));
        const ean = this.normalize(game.ean);
        const matchesQuery =
          !query ||
          title.includes(query) ||
          authors.includes(query) ||
          publishers.includes(query) ||
          ean.includes(query);
        const matchesAvailability = !this.onlyAvailable || !this.loanFor(game);

        return matchesQuery && matchesAvailability;
      })
      .sort((a, b) => this.compareGames(a, b));
  }

  get activeFiltersCount(): number {
    return Number(!!this.query.trim()) + Number(this.onlyAvailable);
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

  toggleImages(): void {
    this.showImages = !this.showImages;
    localStorage.setItem(this.showImagesStorageKey, String(this.showImages));
    this.updateVirtualLayout();
  }

  toggleFilters(): void {
    this.showFilters = !this.showFilters;
  }

  clearFilters(): void {
    this.query = '';
    this.onlyAvailable = false;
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

  private async load(): Promise<void> {
    this.loading = true;
    try {
      const [friend, games, loans] = await Promise.all([
        this.socialSvc.profileByUid(this.friendUid),
        this.gamesSvc.byOwner(this.friendUid) as Promise<GameData[]>,
        this.loansSvc.activeLoanLocksByOwner(this.friendUid),
      ]);

      this.friend = friend;
      this.games = games;
      this.loanByGameId = new Map(loans.map((loan) => [loan.gameId, loan]));
    } catch (e) {
      this.notify.fromError(e, "Impossible de charger la ludotheque de l'ami");
    } finally {
      this.loading = false;
    }
  }

  private updateVirtualLayout(): void {
    const width = window.innerWidth >= 992 ? window.innerWidth / 2 : window.innerWidth;
    const minCardWidth = this.showImages ? 164 : 176;
    const availableWidth = Math.max(0, width - 32);
    const columns = Math.max(1, Math.floor(availableWidth / minCardWidth));

    this.virtualColumns = Math.min(columns, 5);
    setTimeout(() => this.viewport?.checkViewportSize());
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
