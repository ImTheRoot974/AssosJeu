import { ApplicationRef, Injectable, NgZone, inject } from '@angular/core';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { MatSnackBar } from '@angular/material/snack-bar';
import { concat, filter, first, interval } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class PwaUpdateService {
  private appRef = inject(ApplicationRef);
  private updates = inject(SwUpdate, { optional: true });
  private snack = inject(MatSnackBar);
  private zone = inject(NgZone);
  private updatePromptOpen = false;

  init(): void {
    if (!this.updates?.isEnabled) return;

    this.updates.versionUpdates
      .pipe(filter((event): event is VersionReadyEvent => event.type === 'VERSION_READY'))
      .subscribe(() => this.promptReload());

    this.updates.unrecoverable.subscribe(() => {
      const ref = this.snack.open(
        'Une erreur de cache a ete detectee. Recharge l application.',
        'Recharger',
        { duration: 0, verticalPosition: 'bottom' }
      );
      ref.onAction().subscribe(() => this.reload());
    });

    const appIsStable$ = this.appRef.isStable.pipe(first(Boolean));
    const everyQuarterHour$ = interval(15 * 60 * 1000);
    concat(appIsStable$, everyQuarterHour$).subscribe(() => void this.checkForUpdate());

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void this.checkForUpdate();
      }
    });

    window.addEventListener('online', () => void this.checkForUpdate());
  }

  private async checkForUpdate(): Promise<void> {
    if (!this.updates?.isEnabled) return;

    try {
      await this.updates.checkForUpdate();
    } catch {
      // Le prochain focus/navigation relancera une verification.
    }
  }

  private promptReload(): void {
    if (this.updatePromptOpen) return;

    this.updatePromptOpen = true;
    const ref = this.snack.open('Une nouvelle version de AssosJeu est disponible.', 'Mettre a jour', {
      duration: 0,
      verticalPosition: 'bottom',
      panelClass: ['snack-info'],
    });

    ref.afterDismissed().subscribe(() => {
      this.updatePromptOpen = false;
    });
    ref.onAction().subscribe(() => void this.activateAndReload());
  }

  private async activateAndReload(): Promise<void> {
    try {
      await this.updates?.activateUpdate();
    } finally {
      this.reload();
    }
  }

  private reload(): void {
    this.zone.runOutsideAngular(() => window.location.reload());
  }
}
