import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  inject,
  signal,
} from '@angular/core';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameData } from '../../../shared/model/game.model';
import { ActiveLoanSummary, LoanHistoryItem } from '../../../services/loans.service';
import { OperationLoaderComponent } from '../../../shared/operation-loader/operation-loader.component';
import { ConnectivityService } from '../../../core/connectivity.service';

@Component({
  selector: 'app-game-display',
  standalone: true,
  imports: [MaterialModule, OperationLoaderComponent],
  templateUrl: './game-display.component.html',
  styleUrls: ['./game-display.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameDisplayComponent implements OnChanges {
  readonly connectivity = inject(ConnectivityService);
  @Input() game?: GameData;
  @Input() hasActiveLoan: boolean | null = null;
  @Input() activeLoan: ActiveLoanSummary | null = null;
  @Input() loanHistory: LoanHistoryItem[] = [];
  @Input() showStatus = true;
  @Input() showHistory = true;
  @Input() isBusy = false;
  @Input() busyMessage = 'Action en cours...';
  @Output() loan = new EventEmitter<GameData>(); // prêter
  @Output() extendLoan = new EventEmitter<GameData>();
  @Output() returnNow = new EventEmitter<GameData>();

  mainImage = signal<string | null>(null);
  galleryOpen = signal(false);
  galleryIndex = signal(0);
  descriptionExpanded = false;
  contentsExpanded = false;
  peopleExpanded = false;
  historyExpanded = false;
  private swipeStartX: number | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['game']) this.updateMainImage();
  }

  updateMainImage() {
    const catalogImage = this.game?.coverUrl ?? this.game?.images?.[0] ?? null;
    if (catalogImage && /^https?:\/\//i.test(catalogImage)) {
      this.mainImage.set(catalogImage);
      return;
    }

    const first =
      this.game?.coverUrl ??
      this.game?.images?.[0] ??
      // fallback possible si tes importeurs stockent parfois l’image en 1re URL
      this.game?.url?.find((u) => /^https?:\/\//i.test(u)) ??
      null;

    this.mainImage.set(first && /^https?:\/\//i.test(first) ? first : null);
  }

  useAsMain(url: string) {
    if (url && /^https?:\/\//i.test(url)) this.mainImage.set(url);
  }

  openGallery(url: string): void {
    const index = this.validImages.indexOf(url);
    this.galleryIndex.set(Math.max(0, index));
    this.galleryOpen.set(true);
  }

  closeGallery(): void {
    this.galleryOpen.set(false);
  }

  selectGalleryImage(index: number, event?: Event): void {
    event?.stopPropagation();
    const images = this.validImages;
    if (!images[index]) return;
    this.galleryIndex.set(index);
    this.mainImage.set(images[index]);
  }

  previousImage(event?: Event): void {
    event?.stopPropagation();
    const images = this.validImages;
    if (!images.length) return;
    this.selectGalleryImage((this.galleryIndex() - 1 + images.length) % images.length);
  }

  nextImage(event?: Event): void {
    event?.stopPropagation();
    const images = this.validImages;
    if (!images.length) return;
    this.selectGalleryImage((this.galleryIndex() + 1) % images.length);
  }

  startSwipe(event: PointerEvent): void {
    this.swipeStartX = event.clientX;
  }

  endSwipe(event: PointerEvent): void {
    if (this.swipeStartX == null) return;
    const delta = event.clientX - this.swipeStartX;
    this.swipeStartX = null;
    if (Math.abs(delta) < 45) return;
    delta > 0 ? this.previousImage(event) : this.nextImage(event);
  }

  get title(): string {
    return this.game?.title?.trim() || 'Sans titre';
  }

  get subtitle(): string {
    const year = this.game?.year ?? 'année ?';
    const pMin = this.game?.playersMin ?? '?';
    const pMax = this.game?.playersMax ?? '?';
    const age = this.game?.age ? ` · ${this.game.age}` : '';
    const time = this.game?.playtime ? ` · ${this.game.playtime}` : '';
    return `${year} · ${pMin}–${pMax} joueurs${age}${time}`;
  }

  get validImages(): string[] {
    const imageSet = new Set<string>();
    if (this.game?.coverUrl && /^https?:\/\//i.test(this.game.coverUrl)) {
      imageSet.add(this.game.coverUrl);
    }
    for (const image of this.game?.images ?? []) {
      if (/^https?:\/\//i.test(image)) imageSet.add(image);
    }
    if (imageSet.size) return [...imageSet];
    for (const url of this.game?.url ?? []) {
      if (/^https?:\/\//i.test(url)) imageSet.add(url);
    }
    return [...imageSet];
  }

  get galleryImage(): string | null {
    return this.validImages[this.galleryIndex()] ?? this.mainImage();
  }

  get galleryPosition(): string {
    const total = this.validImages.length;
    if (!total) return '';
    return `${this.galleryIndex() + 1} / ${total}`;
  }

  get statusLabel(): string {
    if (this.hasActiveLoan == null) return 'Vérification...';
    return this.hasActiveLoan ? 'En prêt' : 'Disponible';
  }

  get isLate(): boolean {
    const dueDate = this.toDate(this.activeLoan?.dueDate);
    if (!dueDate) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return dueDate < today;
  }

  get loanLine(): string | null {
    if (!this.activeLoan) return null;
    const friend = this.activeLoan.friendName || 'quelqu’un';
    const due = this.formatDate(this.activeLoan.dueDate) ?? 'date inconnue';
    return `Prêté à ${friend} · retour prévu le ${due}`;
  }

  get loanDateLabel(): string {
    return this.formatDate(this.activeLoan?.loanDate) ?? 'date inconnue';
  }

  get dueDateLabel(): string {
    return this.formatDate(this.activeLoan?.dueDate) ?? 'date inconnue';
  }

  get dueStateLabel(): string {
    if (!this.activeLoan) return '';
    const dueDate = this.toDate(this.activeLoan.dueDate);
    if (!dueDate) return 'Retour à vérifier';

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    dueDate.setHours(0, 0, 0, 0);
    const diff = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);

    if (diff < 0) return `En retard de ${Math.abs(diff)} j`;
    if (diff === 0) return "Retour aujourd'hui";
    if (diff === 1) return 'Retour demain';
    return `Retour dans ${diff} j`;
  }

  get description(): string {
    return this.game?.description?.trim() || '';
  }

  get boxContents(): string[] {
    return (this.game?.boxContents ?? []).map((item) => item.trim()).filter(Boolean);
  }

  get catalogSourceLabel(): string {
    const source = this.game?.catalogSource?.trim();
    if (!source) return '';

    const labels: Record<string, string> = {
      bgg: 'BGG',
      gameupc: 'GameUPC',
      manual: 'Manuel',
      myludo: 'MyLudo',
    };

    return labels[source.toLowerCase()] ?? source;
  }

  sanitizeList(arr?: string[]): string[] {
    return (arr ?? []).filter((v) => !!v && v !== 'undefined' && v !== 'null');
  }

  get hasPeople(): boolean {
    return !!(
      this.sanitizeList(this.game?.authors).length ||
      this.sanitizeList(this.game?.designers).length ||
      this.sanitizeList(this.game?.publishers).length ||
      this.game?.ean ||
      this.catalogSourceLabel
    );
  }

  get infoItems(): { icon: string; label: string; value: string }[] {
    const players =
      this.game?.playersMin || this.game?.playersMax
        ? `${this.game?.playersMin ?? '?'}-${this.game?.playersMax ?? '?'} joueurs`
        : '';

    const clean = (v?: string) => (!v || v === 'undefined' || v === 'null' ? '' : v);
    return [
      { icon: 'groups', label: 'Joueurs', value: players },
      { icon: 'schedule', label: 'Durée', value: clean(this.game?.playtime) },
      { icon: 'cake', label: 'Âge', value: clean(this.game?.age) },
      { icon: 'event', label: 'Année', value: this.game?.year ? String(this.game.year) : '' },
    ].filter((item) => !!item.value);
  }

  get visibleHistory(): LoanHistoryItem[] {
    return this.historyExpanded ? this.loanHistory : this.loanHistory.slice(0, 3);
  }

  get activeHistory(): LoanHistoryItem[] {
    return this.loanHistory.filter((loan) => loan.status !== 'returned');
  }

  get returnedHistory(): LoanHistoryItem[] {
    return this.loanHistory.filter((loan) => loan.status === 'returned');
  }

  get visibleReturnedHistory(): LoanHistoryItem[] {
    return this.historyExpanded ? this.returnedHistory : [];
  }

  get hiddenHistoryCount(): number {
    return Math.max(0, this.returnedHistory.length - this.visibleReturnedHistory.length);
  }

  get historySummaryItems(): { icon: string; label: string; value: string }[] {
    if (!this.loanHistory.length) return [];
    const latest = this.loanHistory[0];
    const borrowers = new Set(
      this.loanHistory
        .map((loan) => loan.friendName?.trim())
        .filter((name): name is string => !!name),
    );

    return [
      {
        icon: 'history',
        label: 'Total',
        value: `${this.loanHistory.length} prêt${this.loanHistory.length > 1 ? 's' : ''}`,
      },
      {
        icon: 'person',
        label: 'Dernier',
        value: latest?.friendName || 'Ami',
      },
      {
        icon: 'assignment_turned_in',
        label: 'Terminés',
        value: String(this.returnedHistory.length),
      },
      {
        icon: 'groups',
        label: 'Emprunteurs',
        value: String(borrowers.size || 1),
      },
    ];
  }

  toggleDescription(): void {
    this.descriptionExpanded = !this.descriptionExpanded;
  }

  toggleContents(): void {
    this.contentsExpanded = !this.contentsExpanded;
  }

  togglePeople(): void {
    this.peopleExpanded = !this.peopleExpanded;
  }

  toggleHistory(): void {
    this.historyExpanded = !this.historyExpanded;
  }

  formatDate(value: unknown): string | null {
    const date = this.toDate(value);
    if (!date) return null;

    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  }

  historyStatusLabel(loan: LoanHistoryItem): string {
    if (loan.status === 'returned') return 'Rendu';
    if (loan.status === 'late') return 'En retard';
    return 'En cours';
  }

  historyDueLabel(loan: LoanHistoryItem): string {
    const dueDate = this.toDate(loan.dueDate);
    if (!dueDate || loan.status === 'returned') return '';

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    dueDate.setHours(0, 0, 0, 0);
    const diff = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);

    if (diff < 0) return `Retard ${Math.abs(diff)} j`;
    if (diff === 0) return "Aujourd'hui";
    if (diff === 1) return 'Demain';
    return `Dans ${diff} j`;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.galleryOpen()) this.closeGallery();
  }

  @HostListener('document:keydown.arrowleft', ['$event'])
  onArrowLeft(event: Event): void {
    if (!this.galleryOpen()) return;
    event.preventDefault();
    this.previousImage();
  }

  @HostListener('document:keydown.arrowright', ['$event'])
  onArrowRight(event: Event): void {
    if (!this.galleryOpen()) return;
    event.preventDefault();
    this.nextImage();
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
