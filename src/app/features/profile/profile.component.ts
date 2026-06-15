import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { User } from '@angular/fire/auth';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from '../../shared/material/material.module';
import { OperationLoaderComponent } from '../../shared/operation-loader/operation-loader.component';
import { ScanModeComponent } from '../scan/mode/scan-mode.component';
import { GameData } from '../../shared/model/game.model';
import { GamesService } from '../../services/games.service';
import { ActiveLoanSummary, LoansService } from '../../services/loans.service';
import {
  FriendRequestWithProfile,
  FriendWithProfile,
  SocialService,
} from '../../services/social.service';
import { NotificationService } from '../../shared/snackbar/notification.service';
import { ConnectivityService } from '../../core/connectivity.service';

type LoanWithGame = ActiveLoanSummary & { game?: GameData };

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [MaterialModule, OperationLoaderComponent, RouterLink],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.scss',
})
export class ProfileComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly connectivity = inject(ConnectivityService);
  @ViewChild('qrHost') private qrHost?: ElementRef<HTMLElement>;

  user: User | null = null;
  games: GameData[] = [];
  activeLoans: LoanWithGame[] = [];
  friends: FriendWithProfile[] = [];
  incomingRequests: FriendRequestWithProfile[] = [];
  friendPayload = '';
  loading = signal(true);
  actionMessage = signal<string | null>(null);
  loaderVisible = computed(() => this.loading() || this.actionMessage() !== null);
  loaderMessage = computed(() => this.actionMessage() ?? 'Chargement du profil...');
  avatarBroken = false;
  brokenFriendAvatars = new Set<string>();
  private unsubscribes: Array<() => void> = [];
  private destroyed = false;
  private qrReady = false;

  constructor(
    private socialSvc: SocialService,
    private gamesSvc: GamesService,
    private loansSvc: LoansService,
    private notify: NotificationService,
    private dialog: MatDialog,
  ) {}

  async ngOnInit(): Promise<void> {
    try {
      this.user = await this.socialSvc.upsertMyProfile();
      if (!this.user) return;

      this.friendPayload = this.socialSvc.friendPayload(this.user.uid);
      const [games, loans, friends] = await Promise.all([
        this.gamesSvc.mine() as Promise<GameData[]>,
        this.loansSvc.activeLoansByOwner(this.user.uid),
        this.socialSvc.myFriends(),
      ]);
      const gameById = new Map(games.map((game) => [game.id, game]));
      this.games = games;
      this.activeLoans = loans.map((loan) => ({ ...loan, game: gameById.get(loan.gameId) }));
      this.friends = friends;
      await this.startRealtime();
    } catch (e) {
      this.notify.fromError(e, 'Impossible de charger le profil');
    } finally {
      this.loading.set(false);
      this.renderQr();
    }
  }

  ngAfterViewInit(): void {
    this.qrReady = true;
    this.renderQr();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    for (const unsubscribe of this.unsubscribes) unsubscribe();
  }

  get displayName(): string {
    return this.user?.displayName || this.user?.email?.split('@')[0] || 'Profil';
  }

  get avatarUrl(): string | null {
    return this.avatarBroken ? null : this.user?.photoURL || null;
  }

  onAvatarError(): void {
    this.avatarBroken = true;
  }

  get initials(): string {
    return this.initialsFrom(this.user?.displayName || this.user?.email || 'LB');
  }

  private _favoritesCached: GameData[] | null = null;
  private _favoritesKey = '';
  get favorites(): GameData[] {
    const key = this.games.length + ':' + this.games.filter((g) => g.favorite).length;
    if (this._favoritesKey !== key) {
      this._favoritesCached = this.games.filter((game) => game.favorite);
      this._favoritesKey = key;
    }
    return this._favoritesCached!;
  }

  private _availableCountCached: number | null = null;
  private _availableCountKey = '';
  get availableGamesCount(): number {
    const key = this.games.length + ':' + this.activeLoans.length;
    if (this._availableCountKey !== key) {
      const loanedIds = new Set(this.activeLoans.map((loan) => loan.gameId));
      this._availableCountCached = this.games.filter((game) => !loanedIds.has(game.id)).length;
      this._availableCountKey = key;
    }
    return this._availableCountCached!;
  }

  mainImage(game: GameData): string | null {
    if (game.coverUrl && /^https?:\/\//i.test(game.coverUrl)) return game.coverUrl;
    return game.images?.find((image) => /^https?:\/\//i.test(image)) ?? null;
  }

  friendName(friend: FriendWithProfile): string {
    return friend.profile?.displayName || friend.profile?.email?.split('@')[0] || 'Ami LudoBox';
  }

  requestName(request: FriendRequestWithProfile): string {
    return (
      request.profile?.displayName || request.profile?.email?.split('@')[0] || 'Utilisateur LudoBox'
    );
  }

  friendAvatarUrl(friend: FriendWithProfile): string | null {
    const url = friend.profile?.photoURL?.trim();
    if (!url || this.brokenFriendAvatars.has(friend.friendUid)) return null;
    return url;
  }

  requestAvatarUrl(request: FriendRequestWithProfile): string | null {
    const url = request.profile?.photoURL?.trim();
    if (!url || this.brokenFriendAvatars.has(request.fromUid)) return null;
    return url;
  }

  onFriendAvatarError(friend: FriendWithProfile): void {
    this.brokenFriendAvatars.add(friend.friendUid);
  }

  onRequestAvatarError(request: FriendRequestWithProfile): void {
    this.brokenFriendAvatars.add(request.fromUid);
  }

  friendInitials(friend: FriendWithProfile): string {
    return this.initialsFrom(friend.profile?.displayName || friend.profile?.email || 'LB');
  }

  requestInitials(request: FriendRequestWithProfile): string {
    return this.initialsFrom(request.profile?.displayName || request.profile?.email || 'LB');
  }

  isActionRunning(): boolean {
    return this.actionMessage() !== null;
  }

  async acceptRequest(request: FriendRequestWithProfile): Promise<void> {
    if (this.isActionRunning()) return;
    this.actionMessage.set("Acceptation de la demande d'ami...");
    try {
      await this.socialSvc.acceptFriendRequest(request.id);
      this.notify.success("Demande d'ami acceptee");
    } catch (e) {
      this.notify.fromError(e, "Impossible d'accepter la demande");
    } finally {
      this.actionMessage.set(null);
    }
  }

  async declineRequest(request: FriendRequestWithProfile): Promise<void> {
    if (this.isActionRunning()) return;
    this.actionMessage.set("Refus de la demande d'ami...");
    try {
      await this.socialSvc.declineFriendRequest(request.id);
      this.notify.info("Demande d'ami refusee");
    } catch (e) {
      this.notify.fromError(e, 'Impossible de refuser la demande');
    } finally {
      this.actionMessage.set(null);
    }
  }

  formatDate(value: unknown): string {
    const date = this.toDate(value);
    if (!date) return 'date inconnue';
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  }

  async copyFriendCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.friendPayload);
      this.notify.success('Code ami copie');
    } catch {
      this.notify.info('Copie impossible depuis ce navigateur');
    }
  }

  openFriendScanner(): void {
    const ref = this.dialog.open(ScanModeComponent, {
      width: '520px',
      autoFocus: false,
      data: { mode: 'friend' },
    });

    ref.afterClosed().subscribe(() => void this.refreshFriends());
  }

  private async refreshFriends(): Promise<void> {
    try {
      this.friends = await this.socialSvc.myFriends();
    } catch (e) {
      this.notify.fromError(e, 'Impossible de rafraichir les amis');
    }
  }

  private async startRealtime(): Promise<void> {
    const [friendsUnsubscribe, requestsUnsubscribe] = await Promise.all([
      this.socialSvc.watchMyFriends((friends) => {
        if (!this.destroyed) this.friends = friends;
      }),
      this.socialSvc.watchIncomingFriendRequests((requests) => {
        if (!this.destroyed) this.incomingRequests = requests;
      }),
    ]);
    this.unsubscribes.push(friendsUnsubscribe, requestsUnsubscribe);
  }

  private async renderQr(): Promise<void> {
    if (!this.qrReady || !this.friendPayload || !this.qrHost?.nativeElement) return;
    const { BrowserQRCodeSvgWriter } = await import('@zxing/browser');
    const writer = new BrowserQRCodeSvgWriter();
    const svg = writer.write(this.friendPayload, 190, 190);
    this.qrHost.nativeElement.replaceChildren(svg);
  }

  private initialsFrom(source: string): string {
    return source
      .split(/[ .@_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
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
