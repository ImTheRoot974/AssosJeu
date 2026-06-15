import { AfterViewInit, Component, Inject, Input, OnInit, inject, isDevMode } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Auth } from '@angular/fire/auth';
import { firstValueFrom } from 'rxjs';
import { ZXingScannerModule } from '@zxing/ngx-scanner';

import { GamesService } from '../../../services/games.service';
import { LoansService } from '../../../services/loans.service';
import { SocialService } from '../../../services/social.service';
import { IfDevDirective } from '../../../shared/directive/app-if-dev.directive';
import { GameData } from '../../../shared/model/game.model';
import { ScanMode } from '../../../shared/model/scanMode.model';
import { MaterialModule } from '../../../shared/material/material.module';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { GameBarcodeAddDialogComponent } from '../../games/game-barcode-add-dialog/game-barcode-add-dialog.component';
import {
  GameCandidateChoiceDialogComponent,
  GameCandidateChoiceResult,
} from '../../games/game-candidate-choice-dialog/game-candidate-choice-dialog.component';
import { LoanDialogComponent } from '../../loans/loan-dialog/loan-dialog.component';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { LibraryGameChoiceDialogComponent } from '../library-game-choice-dialog.component';
import { ScannerBaseComponent } from '../scanner-base.component';

@Component({
  selector: 'app-scan-mode',
  imports: [MaterialModule, FormsModule, IfDevDirective, ZXingScannerModule],
  templateUrl: './scan-mode.component.html',
  styleUrl: './scan-mode.component.scss',
})
export class ScanModeComponent extends ScannerBaseComponent implements OnInit, AfterViewInit {
  private router = inject(Router);

  @Input() mode: ScanMode = 'add';

  lastEAN?: string;
  added?: any;
  processing = false;
  loadingLabel = '';
  searchOpening = false;
  friendCode = '';

  constructor(
    private games: GamesService,
    private notify: NotificationService,
    private loansSvc: LoansService,
    private socialSvc: SocialService,
    private dialog: MatDialog,
    private auth: Auth,
    private confirmDialog: ConfirmDialogService,
    private dialogRef: MatDialogRef<ScanModeComponent>,
    @Inject(MAT_DIALOG_DATA) public data?: { mode: ScanMode },
  ) {
    super();
    if (data?.mode) this.mode = data.mode;
  }

  ngOnInit() {
    this.devMode = isDevMode();
  }

  ngAfterViewInit(): void {
    window.setTimeout(() => this.start(), 80);
  }

  get title(): string {
    switch (this.mode) {
      case 'add':
        return 'Scanner un code-barres (Ajout)';
      case 'return':
        return 'Scanner un code-barres (Restitution)';
      case 'loan':
        return 'Scanner un code-barres (Pret)';
      case 'friend':
        return 'Scanner un QR ami';
      default:
        return '';
    }
  }

  async searchGameByTitle() {
    if (this.processing || this.searchOpening) return;

    this.searchOpening = true;
    this.stop();
    this.dialogRef.close();

    const choiceRef = this.dialog.open(GameCandidateChoiceDialogComponent, {
      width: '820px',
      maxWidth: '96vw',
      autoFocus: false,
      restoreFocus: false,
      data: {
        candidates: [],
        query: '',
        allowFallback: false,
      },
    });
    const choice = (await firstValueFrom(choiceRef.afterClosed())) as
      | GameCandidateChoiceResult
      | undefined;
    this.searchOpening = false;
    if (!choice || !('candidate' in choice)) return;

    try {
      this.processing = true;
      this.loadingLabel = 'Preparation de la fiche selectionnee...';
      let gameToAdd: GameData | null = null;

      if (choice.candidate.source === 'myludo' && choice.candidate.myLudoId) {
        gameToAdd = (await this.games.previewByMyLudo('', choice.candidate.myLudoId)).game;
      } else if (choice.candidate.bggId) {
        gameToAdd = (await this.games.previewByBGG('', choice.candidate.bggId)).game;
      }

      if (!gameToAdd) {
        this.notify.info('Cette source ne permet pas de preparer la fiche.');
        return;
      }

      this.processing = false;
      this.loadingLabel = '';
      const ref = this.dialog.open(GameBarcodeAddDialogComponent, {
        width: '960px',
        maxWidth: '96vw',
        autoFocus: false,
        restoreFocus: false,
        data: { game: gameToAdd },
      });
      const saved = await firstValueFrom(ref.afterClosed());
      if (saved) {
        this.added = saved;
        this.dialogRef.close();
        await this.router.navigate(['/games', saved.id]);
      }
    } catch (e) {
      this.notify.fromError(e, "Impossible d'importer ce jeu");
    } finally {
      this.processing = false;
      this.loadingLabel = '';
    }
  }

  async openModeSearch(): Promise<void> {
    if (this.mode === 'add') {
      await this.searchGameByTitle();
      return;
    }

    if (this.mode === 'loan' || this.mode === 'return') {
      await this.searchLibraryGame();
    }
  }

  override start(): void {
    if (this.processing) return;
    super.start();
  }

  async onScanSuccess(value: string): Promise<void> {
    if (!this.scanning || this.processing || this.scanCaptured) return;
    this.scanCaptured = true;
    this.lastEAN = value?.trim();
    await this.sleep(260);
    this.scanning = false;
    await this.handleEAN(value);
  }

  override onCamerasFound(devices: MediaDeviceInfo[]): void {
    if (!devices.length) {
      void this.openSearchFallback('Aucune camera disponible.');
      return;
    }
    super.onCamerasFound(devices);
  }

  protected override onCameraPermissionDenied(): void {
    void this.openSearchFallback('Acces camera refuse.');
  }

  onCameraUnavailable(): void {
    void this.openSearchFallback('Camera indisponible.');
  }

  async searchLibraryGame(): Promise<void> {
    if (this.processing || this.searchOpening || this.mode === 'add' || this.mode === 'friend')
      return;

    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.notify.error('Utilisateur non authentifie');
      return;
    }

    this.searchOpening = true;
    this.stop();
    try {
      this.processing = true;
      this.loadingLabel = 'Chargement de tes jeux...';
      const [games, loans] = await Promise.all([
        this.games.mine() as Promise<GameData[]>,
        this.loansSvc.activeLoansByOwner(ownerUid),
      ]);
      this.processing = false;
      this.loadingLabel = '';
      this.dialogRef.close();

      const ref = this.dialog.open(LibraryGameChoiceDialogComponent, {
        width: '620px',
        maxWidth: '96vw',
        autoFocus: false,
        restoreFocus: false,
        data: { mode: this.mode, games, loans },
      });
      const game = await firstValueFrom(ref.afterClosed());
      if (!game) return;

      if (this.mode === 'return') {
        await this.returnGameById(ownerUid, game);
      } else {
        await this.loanGameById(ownerUid, game);
      }
    } catch (e) {
      this.notify.fromError(e, 'Impossible de rechercher dans tes jeux');
    } finally {
      this.processing = false;
      this.loadingLabel = '';
      this.searchOpening = false;
    }
  }

  private async handleEAN(ean: string) {
    this.lastEAN = ean?.trim();
    if (!this.lastEAN) return;

    const friendUid = this.extractFriendUid(this.lastEAN);
    if (friendUid) {
      await this.handleFriendQr(friendUid);
      return;
    }

    if (this.mode === 'friend') {
      this.notify.info('Ce QR code ne correspond pas a un code ami LudoBox.');
      return;
    }

    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.notify.error('Utilisateur non authentifie');
      return;
    }

    try {
      switch (this.mode) {
        case 'add': {
          this.processing = true;
          this.loadingLabel = 'Recherche du jeu et recuperation des informations...';
          const preview = await this.games.previewByEAN(ean);
          if (preview.existingId) {
            this.notify.info('Ce jeu est deja dans ta bibliotheque.');
            this.dialogRef.close();
            await this.router.navigate(['/games', preview.existingId]);
            return;
          }

          let gameToAdd: GameData = preview.game;
          if (preview.needsChoice || (preview.candidates?.length ?? 0) > 1) {
            this.processing = false;
            this.loadingLabel = '';
            const choiceRef = this.dialog.open(GameCandidateChoiceDialogComponent, {
              width: '820px',
              maxWidth: '96vw',
              autoFocus: false,
              restoreFocus: false,
              data: {
                candidates: preview.candidates ?? [],
                query: preview.game?.title,
              },
            });
            const choice = (await firstValueFrom(choiceRef.afterClosed())) as
              | GameCandidateChoiceResult
              | undefined;
            if (!choice) return;

            if ('candidate' in choice) {
              this.processing = true;
              this.loadingLabel = 'Preparation de la fiche selectionnee...';
              if (choice.candidate.source === 'myludo' && choice.candidate.myLudoId) {
                gameToAdd = (await this.games.previewByMyLudo(ean, choice.candidate.myLudoId)).game;
              } else if (choice.candidate.bggId) {
                gameToAdd = (await this.games.previewByBGG(ean, choice.candidate.bggId)).game;
              }
            }
          }

          this.processing = false;
          this.loadingLabel = '';
          const ref = this.dialog.open(GameBarcodeAddDialogComponent, {
            width: '960px',
            maxWidth: '96vw',
            autoFocus: false,
            restoreFocus: false,
            data: { game: gameToAdd },
          });
          const saved = await firstValueFrom(ref.afterClosed());
          if (saved) {
            this.added = saved;
            this.dialogRef.close();
            await this.router.navigate(['/games', saved.id]);
          }
          break;
        }
        case 'return': {
          const game = await this.gameByEAN(ownerUid, ean);
          await this.returnGameById(ownerUid, game);
          break;
        }
        case 'loan': {
          const game = await this.gameByEAN(ownerUid, ean);
          await this.loanGameById(ownerUid, game);
          break;
        }
        default:
          break;
      }
    } catch (e) {
      this.notify.fromError(e, "Une erreur s'est produite !");
    } finally {
      this.scanning = false;
      this.processing = false;
      this.loadingLabel = '';
    }
  }

  private async gameByEAN(ownerUid: string, ean: string): Promise<GameData> {
    const games = (await this.games.mine()) as GameData[];
    const normalized = ean.replace(/\D+/g, '');
    const game = games.find((item) => (item.ean ?? '').replace(/\D+/g, '') === normalized);
    if (!game) throw new Error(`Aucun jeu trouve dans ta bibliotheque pour l'EAN ${normalized}.`);
    return game;
  }

  private async returnGameById(ownerUid: string, game: GameData): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Confirmer la restitution',
      message: `Restituer "${game.title ?? 'ce jeu'}" maintenant ?`,
      confirmLabel: 'Restituer',
      cancelLabel: 'Annuler',
      icon: 'assignment_turned_in',
    });
    if (!ok) {
      this.notify.info('Restitution annulee');
      return;
    }

    try {
      this.processing = true;
      this.loadingLabel = 'Enregistrement de la restitution...';
      await this.loansSvc.returnByGame(ownerUid, game.id!);
      this.notify.success('Restitution enregistree. Le jeu est a nouveau disponible.');
      this.dialogRef.close();
    } catch (e) {
      this.notify.fromError(e, 'Erreur lors de la restitution');
    }
  }

  private async loanGameById(ownerUid: string, game: GameData): Promise<void> {
    const ref = this.dialog.open(LoanDialogComponent, {
      height: '325px',
      width: '340px',
      data: { title: game.title ?? this.lastEAN, ownerUid },
      autoFocus: false,
      restoreFocus: false,
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result) {
      this.notify.info('Pret annule');
      return;
    }
    try {
      this.processing = true;
      this.loadingLabel = 'Enregistrement du pret...';
      const { friendName, dueDate } = result;
      await this.loansSvc.loanByGameId(game.id!, ownerUid, friendName, new Date(dueDate));
      this.notify.success('Pret cree avec succes');
      this.dialogRef.close();
    } catch (e) {
      this.notify.fromError(e, 'Impossible de creer le pret');
    }
  }

  async submitManual() {
    const ean = this.manualEAN.trim();
    if (!ean) {
      this.notify.info('Entre un code-barres');
      return;
    }
    await this.handleEAN(ean);
    this.manualEAN = '';
  }

  async submitFriendCode() {
    const code = this.friendCode.trim();
    if (!code) {
      this.notify.info('Entre un code ami');
      return;
    }

    const friendUid = this.extractFriendUid(code) ?? code;
    this.lastEAN = code;
    await this.handleFriendQr(friendUid);
    this.friendCode = '';
  }

  override stop(): void {
    super.stop();
    this.processing = false;
    this.loadingLabel = '';
  }

  refocus(): void {
    if (!this.scanning) return;
    this.scanning = false;
    this.scanCaptured = false;
    window.setTimeout(() => {
      this.scanning = true;
    }, 150);
  }

  private async openSearchFallback(message: string): Promise<void> {
    if (this.processing || this.searchOpening) return;

    this.stop();
    this.notify.info(message);
    if (this.mode === 'add') {
      await this.searchGameByTitle();
      return;
    }
    if (this.mode === 'loan' || this.mode === 'return') {
      await this.searchLibraryGame();
    }
  }

  private extractFriendUid(raw: string): string | null {
    const value = raw.trim();
    const prefix = 'ludobox:add-friend:';
    if (!value.startsWith(prefix)) return null;
    return value.slice(prefix.length).trim() || null;
  }

  private async handleFriendQr(friendUid: string): Promise<void> {
    if (!this.auth.currentUser) {
      this.notify.error('Utilisateur non authentifie');
      return;
    }

    try {
      this.processing = true;
      this.loadingLabel = "Envoi de la demande d'ami...";
      const result = await this.socialSvc.addFriendByUid(friendUid);
      if (result.status === 'already-friends') {
        this.notify.info('Vous etes deja amis.');
      } else if (result.status === 'accepted') {
        this.notify.success('Demande acceptee. Ami ajoute avec succes.');
      } else {
        this.notify.success("Demande d'ami envoyee.");
      }
      this.dialogRef.close();
      await this.router.navigate(['/profile']);
    } catch (e) {
      this.notify.fromError(e, "Impossible d'envoyer la demande d'ami");
    } finally {
      this.processing = false;
      this.loadingLabel = '';
    }
  }
}
