// loans.service.ts
import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import {
  Firestore,
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  deleteDoc,
  where,
  query,
  getDocs,
  limit,
  updateDoc,
  onSnapshot,
} from '@angular/fire/firestore';

type LoanStatus = 'ongoing' | 'returned' | 'late';
interface Loan {
  id?: string;
  gameId: string;
  ownerUid: string;
  friendName: string;
  loanDate: unknown; // serverTimestamp()
  dueDate: Timestamp;
  status: LoanStatus;
  returnedAt?: unknown; // serverTimestamp()
}

interface ActiveLock {
  loanId: string;
  gameId: string;
  ownerUid: string;
  lockedAt: unknown; // serverTimestamp()
  status: 'ongoing';
}

export interface ActiveLoanSummary {
  id: string;
  gameId: string;
  friendName: string;
  loanDate?: unknown;
  dueDate?: Timestamp;
  status: LoanStatus;
  returnedAt?: unknown;
}

export interface LoanHistoryItem extends ActiveLoanSummary {}

@Injectable({ providedIn: 'root' })
export class LoansService {
  private db = inject(Firestore);
  private injector = inject(EnvironmentInjector);

  private static readonly CACHE_KEY = 'ludobox_loans_cache';
  private cachedActiveLoans: ActiveLoanSummary[] | null = null;
  private cachedLoansUid: string | null = null;

  invalidateLoanCache(): void {
    this.cachedActiveLoans = null;
    this.cachedLoansUid = null;
    try {
      localStorage.removeItem(LoansService.CACHE_KEY);
    } catch {
      /* SSR safe */
    }
  }

  private loadLoanCache(): void {
    try {
      const raw = localStorage.getItem(LoansService.CACHE_KEY);
      if (!raw) return;
      const { uid, loans } = JSON.parse(raw);
      if (uid && loans) {
        this.cachedLoansUid = uid;
        this.cachedActiveLoans = loans;
      }
    } catch {
      localStorage.removeItem(LoansService.CACHE_KEY);
    }
  }

  private saveLoanCache(): void {
    try {
      if (this.cachedActiveLoans && this.cachedLoansUid) {
        localStorage.setItem(
          LoansService.CACHE_KEY,
          JSON.stringify({ uid: this.cachedLoansUid, loans: this.cachedActiveLoans }),
        );
      }
    } catch {
      /* quota exceeded – ignore */
    }
  }

  private lockId(ownerUid: string, gameId: string) {
    return `${ownerUid}_${gameId}`;
  }

  private toTimestamp(d: Date | string | Timestamp): Timestamp {
    if (d instanceof Timestamp) return d;
    const date = typeof d === 'string' ? new Date(d) : d;
    if (isNaN(date.getTime())) throw new Error('dueDate invalide');
    return Timestamp.fromDate(date);
  }

  private inCtx<T>(fn: () => Promise<T>): Promise<T> {
    return runInInjectionContext(this.injector, fn);
  }

  async loanByGameId(
    gameId: string,
    ownerUid: string,
    friendName: string,
    dueDate: Date | string | Timestamp,
  ) {
    if (!gameId || !ownerUid || !friendName || !dueDate) throw new Error('Paramètres manquants');
    const dueTs = this.toTimestamp(dueDate);
    const result = await this.inCtx(() =>
      runTransaction(this.db, async (tx) => {
        const loansCol = collection(this.db, 'loans');
        const newLoanRef = doc(loansCol);
        const lockRef = doc(this.db, 'activeLoans', this.lockId(ownerUid, gameId));

        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) throw new Error('Ce jeu est déjà prêté (prêt en cours).');

        const data: Loan = {
          gameId,
          ownerUid,
          friendName,
          loanDate: serverTimestamp(),
          dueDate: dueTs,
          status: 'ongoing',
        };
        tx.set(newLoanRef, data);

        tx.set(lockRef, {
          loanId: newLoanRef.id,
          gameId,
          ownerUid,
          lockedAt: serverTimestamp(),
          status: 'ongoing',
        });

        return { id: newLoanRef.id };
      }),
    );
    this.invalidateLoanCache();
    return result;
  }

  /** Récupère le lock actif pour (ownerUid, gameId) */
  async getActiveLock(ownerUid: string, gameId: string): Promise<ActiveLock | null> {
    const lockRef = doc(this.db, 'activeLoans', this.lockId(ownerUid, gameId));
    const snap = await this.inCtx(() => getDoc(lockRef));
    return snap.exists() ? (snap.data() as ActiveLock) : null;
  }

  /** Restitue à partir du couple (ownerUid, gameId) en s'appuyant sur activeLoans */
  async returnByGame(ownerUid: string, gameId: string) {
    if (!ownerUid || !gameId) throw new Error('Paramètres manquants');

    const lockRef = doc(this.db, 'activeLoans', this.lockId(ownerUid, gameId));
    const lockSnap = await this.inCtx(() => getDoc(lockRef));
    if (!lockSnap.exists()) throw new Error('Aucun prêt en cours pour ce jeu.');

    const { loanId } = lockSnap.data() as ActiveLock;
    await this.markReturnedSafe(loanId);
    await this.inCtx(() => deleteDoc(lockRef));
    this.invalidateLoanCache();
  }

  async extendLoan(loanId: string, dueDate: Date | string | Timestamp): Promise<void> {
    if (!loanId || !dueDate) throw new Error('Paramètres manquants');
    const dueTs = this.toTimestamp(dueDate);
    const loanRef = doc(this.db, 'loans', loanId);

    await this.inCtx(() =>
      updateDoc(loanRef, {
        dueDate: dueTs,
        status: 'ongoing',
      }),
    );
  }

  async returnByEAN(ownerUid: string, ean: string): Promise<void> {
    const gameId = await this.findGameIdByEAN(ownerUid, ean);
    await this.returnByGame(ownerUid, gameId);
  }

  // Prêt rapide par EAN (exemple : ami par défaut ou placeholder)
  async loanByEAN(
    ownerUid: string,
    ean: string,
    friendName: string,
    dueDate: Date | string | Timestamp,
  ): Promise<void> {
    const gameId = await this.findGameIdByEAN(ownerUid, ean);
    await this.loanByGameId(gameId, ownerUid, friendName, dueDate);
  }

  /**
   * Met le prêt en "returned" (sécurisé pour tes rules)
   * -> transaction réservée à la MAJ du prêt uniquement
   */
  private async markReturnedSafe(loanId: string) {
    const loanRef = doc(this.db, 'loans', loanId);
    await this.inCtx(() =>
      runTransaction(this.db, async (tx) => {
        const loanSnap = await tx.get(loanRef);
        if (!loanSnap.exists()) throw new Error('Prêt introuvable.');
        const loan = loanSnap.data() as Loan;
        if (loan.status === 'returned') return;

        tx.update(loanRef, {
          status: 'returned',
          returnedAt: serverTimestamp(),
        });
      }),
    );
  }

  async isAvailable(gameId: string, ownerUid: string): Promise<boolean> {
    return this.inCtx(async () => {
      const lockRef = doc(this.db, 'activeLoans', this.lockId(ownerUid, gameId));
      const snap = await getDoc(lockRef);
      return !snap.exists();
    });
  }

  async activeLoansByOwner(ownerUid: string, forceRefresh = false): Promise<ActiveLoanSummary[]> {
    if (!ownerUid) return [];
    if (!this.cachedActiveLoans) this.loadLoanCache();
    if (!forceRefresh && this.cachedActiveLoans && this.cachedLoansUid === ownerUid) {
      return this.cachedActiveLoans;
    }

    const result = await this.inCtx(async () => {
      const loansCol = collection(this.db, 'loans');
      const q = query(loansCol, where('ownerUid', '==', ownerUid));
      const snap = await getDocs(q);

      return snap.docs
        .map((d) => {
          const loan = d.data() as Loan;
          return {
            id: d.id,
            gameId: loan.gameId,
            friendName: loan.friendName,
            loanDate: loan.loanDate,
            dueDate: loan.dueDate,
            status: loan.status,
            returnedAt: loan.returnedAt,
          };
        })
        .filter((loan) => loan.status === 'ongoing' || loan.status === 'late');
    });

    this.cachedActiveLoans = result;
    this.cachedLoansUid = ownerUid;
    this.saveLoanCache();
    return result;
  }

  async activeLoanLocksByOwner(ownerUid: string): Promise<ActiveLoanSummary[]> {
    if (!ownerUid) return [];

    return this.inCtx(async () => {
      const locksCol = collection(this.db, 'activeLoans');
      const q = query(locksCol, where('ownerUid', '==', ownerUid));
      const snap = await getDocs(q);

      return snap.docs.map((d) => {
        const lock = d.data() as ActiveLock;
        return {
          id: lock.loanId,
          gameId: lock.gameId,
          friendName: '',
          status: 'ongoing',
        };
      });
    });
  }

  async historyByGame(ownerUid: string, gameId: string): Promise<LoanHistoryItem[]> {
    if (!ownerUid || !gameId) return [];

    return this.inCtx(async () => {
      const loansCol = collection(this.db, 'loans');
      const q = query(loansCol, where('ownerUid', '==', ownerUid), where('gameId', '==', gameId));
      const snap = await getDocs(q);

      return snap.docs
        .map((d) => {
          const loan = d.data() as Loan;
          return {
            id: d.id,
            gameId: loan.gameId,
            friendName: loan.friendName,
            loanDate: loan.loanDate,
            dueDate: loan.dueDate,
            status: loan.status,
            returnedAt: loan.returnedAt,
          };
        })
        .sort(
          (a, b) =>
            this.timeValue(b.loanDate ?? b.dueDate) - this.timeValue(a.loanDate ?? a.dueDate),
        );
    });
  }

  async findGameIdByEAN(ownerUid: string, eanRaw: string): Promise<string> {
    const ean = this.normalizeEAN(eanRaw);
    if (!ownerUid || !ean) throw new Error('ownerUid ou EAN manquant');

    return this.inCtx(async () => {
      const gamesCol = collection(this.db, 'games');
      const q = query(
        gamesCol,
        where('ownerUid', '==', ownerUid),
        where('ean', '==', ean),
        limit(1),
      );

      const snap = await getDocs(q);
      if (snap.empty) {
        throw new Error(`Aucun jeu trouvé pour l'EAN ${ean}.`);
      }
      return snap.docs[0].id;
    });
  }

  private normalizeEAN(ean: string): string {
    return (ean ?? '').toString().replace(/\D+/g, '');
  }

  private timeValue(value: unknown): number {
    if (!value) return 0;
    if (value instanceof Timestamp) return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
      return value.toDate().getTime();
    }
    return 0;
  }

  /** Écoute en temps réel le nombre de prêts en retard (dueDate dépassée) pour un utilisateur. */
  watchLateLoansCount(ownerUid: string, callback: (count: number) => void): () => void {
    return runInInjectionContext(this.injector, () => {
      const now = Timestamp.now();
      const loansCol = collection(this.db, 'loans');
      const q = query(
        loansCol,
        where('ownerUid', '==', ownerUid),
        where('status', '==', 'ongoing'),
        where('dueDate', '<', now),
      );
      return onSnapshot(
        q,
        (snap) => callback(snap.size),
        (err) => {
          console.error('watchLateLoansCount error:', err);
          callback(0);
        },
      );
    });
  }
}
