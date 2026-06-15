import { Component, OnInit, signal, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Auth } from '@angular/fire/auth';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBarRef } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';

import { GamesService } from '../../../services/games.service';
import { ActiveLoanSummary, LoanHistoryItem, LoansService } from '../../../services/loans.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { MaterialModule } from '../../../shared/material/material.module';
import { GameData } from '../../../shared/model/game.model';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { SnackbarComponent } from '../../../shared/snackbar/snackbar.component';
import { LoanDialogComponent } from '../../loans/loan-dialog/loan-dialog.component';
import { GameDisplayComponent } from '../game-display/game-display.component';
import { GameEditorComponent } from '../game-editor/game-editor.component';
import { ConnectivityService } from '../../../core/connectivity.service';

@Component({
  selector: 'app-game-detail',
  imports: [MaterialModule, GameDisplayComponent, GameEditorComponent],
  templateUrl: './game-detail.component.html',
  styleUrls: ['./game-detail.component.scss'],
})
export class GameDetailComponent implements OnInit {
  readonly connectivity = inject(ConnectivityService);
  game: GameData | null = null;
  isBusy = signal(false);
  busyMessage = signal('Action en cours...');
  hasActiveLoan = signal<boolean | null>(null);
  activeLoan: ActiveLoanSummary | null = null;
  loanHistory: LoanHistoryItem[] = [];
  editMode = false;
  gameId = '';
  friendUid: string | null = null;

  get isOwner(): boolean {
    return !this.friendUid;
  }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private gamesSvc: GamesService,
    private loansSvc: LoansService,
    private dialog: MatDialog,
    private auth: Auth,
    private notify: NotificationService,
    private confirmDialog: ConfirmDialogService,
  ) {}

  async ngOnInit() {
    this.gameId = this.route.snapshot.paramMap.get('id')!;
    this.friendUid = this.route.snapshot.paramMap.get('uid') ?? null;
    this.game = await this.gamesSvc.byId(this.gameId);

    if (this.isOwner) {
      await this.refreshLoanState();
    }
  }

  onEditorChange(g: GameData) {
    this.game = g;
  }

  async onEditorSave(g: GameData) {
    if (this.game?.catalogId) {
      this.editMode = false;
      this.notify.info('Cette fiche vient du catalogue et ne peut pas etre modifiee.');
      return;
    }

    await this.gamesSvc
      .UpdateGame(this.gameId, g)
      .then(() => {
        this.editMode = false;
        this.notify.success('Jeu mis a jour avec succes !');
      })
      .catch((e) => {
        this.notify.fromError(e);
        console.error(e);
      });
  }

  async loan(): Promise<MatSnackBarRef<SnackbarComponent>> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) return this.notify.error('Utilisateur non authentifie');
    if (!this.game?.id) return this.notify.error('Aucun jeu charge !');

    const ref = this.dialog.open(LoanDialogComponent, {
      height: '325px',
      width: '340px',
      data: { title: this.game?.title, ownerUid },
      autoFocus: false,
      restoreFocus: false,
    });

    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return this.notify.info('Pret annule');

    this.setBusy('Creation du pret...');
    try {
      const { friendName, dueDate } = result;
      await this.loansSvc.loanByGameId(this.game.id, ownerUid, friendName, new Date(dueDate));
      await this.refreshLoanState();
      return this.notify.success('Pret cree avec succes');
    } catch (e) {
      return this.notify.fromError(e, 'Impossible de creer le pret');
    } finally {
      this.isBusy.set(false);
    }
  }

  async returnNow(): Promise<MatSnackBarRef<SnackbarComponent>> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) return this.notify.error('Utilisateur non authentifie');
    if (!this.game?.id) return this.notify.error('Aucun jeu charge !');

    const ok = await this.confirmDialog.confirm({
      title: 'Confirmer la restitution',
      message: `Restituer "${this.game?.title ?? 'ce jeu'}" maintenant ?`,
      confirmLabel: 'Restituer',
      cancelLabel: 'Annuler',
      icon: 'assignment_turned_in',
    });
    if (!ok) return this.notify.info('Restitution annulee');

    this.setBusy('Restitution en cours...');
    try {
      await this.loansSvc.returnByGame(ownerUid, this.game.id);
      await this.refreshLoanState();
      return this.notify.success('Restitution enregistree. Le jeu est a nouveau disponible.');
    } catch (e) {
      return this.notify.fromError(e, 'Erreur lors de la restitution');
    } finally {
      this.isBusy.set(false);
    }
  }

  async extendLoan(): Promise<MatSnackBarRef<SnackbarComponent>> {
    if (!this.activeLoan) return this.notify.error('Aucun pret en cours a prolonger');

    const ref = this.dialog.open(LoanDialogComponent, {
      height: '260px',
      width: '340px',
      data: {
        title: this.game?.title,
        mode: 'extend',
        friendName: this.activeLoan.friendName,
        dueDate: this.activeLoan.dueDate,
      },
      autoFocus: false,
      restoreFocus: false,
    });

    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return this.notify.info('Prolongation annulee');

    this.setBusy('Prolongation du pret...');
    try {
      await this.loansSvc.extendLoan(this.activeLoan.id, new Date(result.dueDate));
      await this.refreshLoanState();
      return this.notify.success('Pret prolonge avec succes');
    } catch (e) {
      return this.notify.fromError(e, 'Impossible de prolonger le pret');
    } finally {
      this.isBusy.set(false);
    }
  }

  async toggleFavorite(): Promise<void> {
    if (!this.game?.id || this.isBusy()) return;
    const next = !this.game.favorite;
    this.setBusy(next ? 'Ajout aux favoris...' : 'Retrait des favoris...');

    try {
      await this.gamesSvc.setFavorite(this.game.id, next);
      this.game = { ...this.game, favorite: next };
      this.notify.success(next ? 'Jeu ajoute aux favoris' : 'Jeu retire des favoris');
    } catch (e) {
      this.notify.fromError(e, 'Impossible de modifier le favori');
    } finally {
      this.isBusy.set(false);
    }
  }

  async deleteGame(): Promise<void> {
    if (!this.game?.id || this.isBusy()) return;

    const ok = await this.confirmDialog.confirm({
      title: 'Supprimer ce jeu ?',
      message: `Retirer "${this.game.title ?? 'ce jeu'}" de ta bibliotheque ?`,
      details:
        'Cette action supprimera aussi les prets et historiques associes a ce jeu, uniquement pour ton compte.',
      confirmLabel: 'Supprimer',
      cancelLabel: 'Annuler',
      icon: 'delete_forever',
      tone: 'danger',
    });
    if (!ok) return;

    this.setBusy('Suppression du jeu...');
    try {
      await this.gamesSvc.deleteUserGame(this.game.id);
      this.notify.success('Jeu supprime de ta bibliotheque');
      await this.router.navigate(['/games']);
    } catch (e) {
      this.notify.fromError(e, 'Impossible de supprimer ce jeu');
    } finally {
      this.isBusy.set(false);
    }
  }

  private setBusy(message: string): void {
    this.busyMessage.set(message);
    this.isBusy.set(true);
  }

  private async refreshLoanState(): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid || !this.game?.id) {
      this.activeLoan = null;
      this.loanHistory = [];
      this.hasActiveLoan.set(false);
      return;
    }

    try {
      const [activeLoans, history] = await Promise.all([
        this.loansSvc.activeLoansByOwner(ownerUid),
        this.loansSvc.historyByGame(ownerUid, this.game.id),
      ]);
      this.activeLoan = activeLoans.find((loan) => loan.gameId === this.game?.id) ?? null;
      this.loanHistory = history;
      this.hasActiveLoan.set(!!this.activeLoan);
    } catch (e) {
      this.activeLoan = null;
      this.loanHistory = [];
      this.hasActiveLoan.set(false);
      this.notify.fromError(e, "Impossible de verifier l'etat du pret");
    }
  }
}
