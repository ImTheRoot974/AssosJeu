import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from '../../../shared/material/material.module';
import { CatalogGame, GamesService } from '../../../services/games.service';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { OperationLoaderComponent } from '../../../shared/operation-loader/operation-loader.component';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { ImagePreviewDialogComponent } from '../../games/game-editor/image-preview-dialog.component';

type CatalogDraft = {
  title: string;
  year: string;
  ean: string;
  playersMin: string;
  playersMax: string;
  age: string;
  playtime: string;
  description: string;
  coverUrl: string;
  images: string;
  boxContents: string;
  authors: string;
  designers: string;
  publishers: string;
};

@Component({
  selector: 'app-catalog-admin',
  standalone: true,
  imports: [FormsModule, MaterialModule, OperationLoaderComponent],
  templateUrl: './catalog-admin.component.html',
  styleUrl: './catalog-admin.component.scss',
})
export class CatalogAdminComponent implements OnInit {
  query = '';
  loading = false;
  saving = false;
  deleting = false;
  canManage = false;
  accessChecked = false;
  creating = false;
  showIncompleteOnly = false;
  newImageUrl = '';
  results: CatalogGame[] = [];
  selected: CatalogGame | null = null;
  draft: CatalogDraft = this.emptyDraft();

  constructor(
    private games: GamesService,
    private notify: NotificationService,
    private confirmDialog: ConfirmDialogService,
    private dialog: MatDialog,
  ) {}

  async ngOnInit(): Promise<void> {
    try {
      this.canManage = await this.games.canManageCatalog();
    } catch {
      this.canManage = false;
    }
    this.accessChecked = true;
    if (!this.canManage) return;
    await this.search();
  }

  async search(): Promise<void> {
    if (!this.canManage) return;
    this.loading = true;
    try {
      this.results = await this.games.searchCatalog(this.query);
      this.syncSelectionWithFilter();
    } catch (e) {
      this.notify.fromError(e, 'Impossible de rechercher dans le catalogue');
    } finally {
      this.loading = false;
    }
  }

  select(game: CatalogGame): void {
    this.creating = false;
    this.selected = game;
    this.draft = this.toDraft(game);
  }

  newCatalogGame(): void {
    this.creating = true;
    this.selected = null;
    this.draft = this.emptyDraft();
  }

  async save(): Promise<void> {
    if ((!this.selected && !this.creating) || !this.canManage || this.saving || this.deleting)
      return;

    this.saving = true;
    try {
      if (this.creating) {
        const created = await this.games.createCatalogGame(this.toPatch());
        this.notify.success('Fiche catalogue creee');
        this.query = created.catalogId;
        this.creating = false;
      } else if (this.selected) {
        await this.games.updateCatalogGame(this.selected.catalogId, this.toPatch());
        this.notify.success('Fiche catalogue mise a jour');
      }
      await this.search();
      const refreshed = this.results.find((game) =>
        this.selected ? game.catalogId === this.selected.catalogId : game.catalogId === this.query,
      );
      if (refreshed) this.select(refreshed);
    } catch (e) {
      this.notify.fromError(e, 'Impossible de sauvegarder la fiche catalogue');
    } finally {
      this.saving = false;
    }
  }

  async deleteSelected(): Promise<void> {
    if (!this.selected || this.creating || !this.canManage || this.saving || this.deleting) return;

    const title = this.selected.title || this.selected.catalogId;
    const ok = await this.confirmDialog.confirm({
      title: `Supprimer "${title}" ?`,
      message: 'Cette fiche sera supprimee du catalogue.',
      details:
        'Cette action supprimera aussi ce jeu chez tous les utilisateurs, ainsi que les prets et historiques associes.',
      confirmLabel: 'Supprimer',
      cancelLabel: 'Annuler',
      icon: 'delete_forever',
      tone: 'danger',
    });
    if (!ok) return;

    this.deleting = true;
    try {
      const res = await this.games.deleteCatalogGame(this.selected.catalogId);
      this.notify.success(
        `Fiche supprimee : ${res.deleted.games} jeu(x), ${res.deleted.loans} pret(s)`,
      );
      this.selected = null;
      this.draft = this.emptyDraft();
      await this.search();
    } catch (e) {
      this.notify.fromError(e, 'Impossible de supprimer la fiche catalogue');
    } finally {
      this.deleting = false;
    }
  }

  trackCatalog(_index: number, game: CatalogGame): string {
    return game.catalogId;
  }

  get selectedImages(): string[] {
    return this.lines(this.draft.images);
  }

  get coverImage(): string {
    return this.draft.coverUrl.trim() || this.selectedImages[0] || '';
  }

  get selectedContents(): string[] {
    return this.lines(this.draft.boxContents);
  }

  get visibleResults(): CatalogGame[] {
    return this.showIncompleteOnly
      ? this.results.filter((game) => this.isIncomplete(game))
      : this.results;
  }

  get visibleResultLabel(): string {
    if (!this.showIncompleteOnly) return `${this.results.length} fiche(s)`;
    return `${this.visibleResults.length} / ${this.results.length} fiche(s)`;
  }

  toggleIncompleteFilter(): void {
    this.showIncompleteOnly = !this.showIncompleteOnly;
    this.syncSelectionWithFilter();
  }

  isIncomplete(game: CatalogGame): boolean {
    const hasImage = !!game.coverUrl?.trim() || !!game.images?.some((image) => !!image?.trim());
    return (
      !game.title?.trim() ||
      !hasImage ||
      !game.year ||
      !game.playersMin ||
      !game.playersMax ||
      !game.age?.trim() ||
      !game.playtime?.trim() ||
      !game.description?.trim()
    );
  }

  addImage(): void {
    const image = this.newImageUrl.trim();
    if (!this.isHttpImage(image)) {
      this.notify.info('Ajoute une URL image valide.');
      return;
    }

    const images = this.selectedImages;
    if (images.includes(image)) {
      this.notify.info('Cette image existe deja.');
      return;
    }

    this.setImages([...images, image]);
    if (!this.draft.coverUrl.trim()) this.draft.coverUrl = image;
    this.newImageUrl = '';
  }

  removeImage(image: string): void {
    const images = this.selectedImages.filter((item) => item !== image);
    this.setImages(images);
    if (this.draft.coverUrl.trim() === image) {
      this.draft.coverUrl = images[0] ?? '';
    }
  }

  setCoverImage(image: string): void {
    if (!this.isHttpImage(image)) return;
    this.draft.coverUrl = image;
  }

  moveImage(image: string, direction: -1 | 1): void {
    const images = this.selectedImages;
    const index = images.indexOf(image);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= images.length) return;

    const next = [...images];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    this.setImages(next);
  }

  openImagePreview(url: string): void {
    if (!this.isHttpImage(url)) return;
    this.dialog.open(ImagePreviewDialogComponent, {
      data: { url },
      width: '760px',
      maxWidth: '94vw',
      autoFocus: false,
      restoreFocus: false,
    });
  }

  private toPatch(): Partial<CatalogGame> {
    return {
      title: this.draft.title.trim(),
      ean: this.draft.ean.trim(),
      year: this.numberValue(this.draft.year),
      playersMin: this.numberValue(this.draft.playersMin),
      playersMax: this.numberValue(this.draft.playersMax),
      age: this.draft.age.trim(),
      playtime: this.draft.playtime.trim(),
      description: this.draft.description.trim(),
      coverUrl: this.draft.coverUrl.trim(),
      images: this.lines(this.draft.images),
      boxContents: this.lines(this.draft.boxContents),
      authors: this.csv(this.draft.authors),
      designers: this.csv(this.draft.designers),
      publishers: this.csv(this.draft.publishers),
    };
  }

  private toDraft(game: CatalogGame): CatalogDraft {
    return {
      title: game.title ?? '',
      ean: game.ean ?? '',
      year: game.year ? String(game.year) : '',
      playersMin: game.playersMin ? String(game.playersMin) : '',
      playersMax: game.playersMax ? String(game.playersMax) : '',
      age: game.age ?? '',
      playtime: game.playtime ?? '',
      description: game.description ?? '',
      coverUrl: game.coverUrl ?? game.images?.[0] ?? '',
      images: (game.images ?? []).join('\n'),
      boxContents: (game.boxContents ?? []).join('\n'),
      authors: (game.authors ?? []).join(', '),
      designers: (game.designers ?? []).join(', '),
      publishers: (game.publishers ?? []).join(', '),
    };
  }

  private emptyDraft(): CatalogDraft {
    return {
      title: '',
      ean: '',
      year: '',
      playersMin: '',
      playersMax: '',
      age: '',
      playtime: '',
      description: '',
      coverUrl: '',
      images: '',
      boxContents: '',
      authors: '',
      designers: '',
      publishers: '',
    };
  }

  private lines(value: string): string[] {
    return value
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  private setImages(images: string[]): void {
    this.draft.images = [...new Set(images.map((image) => image.trim()).filter(Boolean))].join(
      '\n',
    );
  }

  private isHttpImage(value: string): boolean {
    return /^https?:\/\/\S+/i.test(value.trim());
  }

  private csv(value: string): string[] {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private numberValue(value: string): number | undefined {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }

  private syncSelectionWithFilter(): void {
    if (this.creating) return;

    const visible = this.visibleResults;
    if (!visible.length) {
      this.selected = null;
      this.draft = this.emptyDraft();
      return;
    }

    const stillVisible = this.selected
      ? visible.some((game) => game.catalogId === this.selected?.catalogId)
      : false;
    if (!stillVisible) this.select(visible[0]);
  }
}
