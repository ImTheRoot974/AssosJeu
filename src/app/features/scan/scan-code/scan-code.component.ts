import { Component, OnInit, isDevMode } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogRef } from '@angular/material/dialog';
import { ZXingScannerModule } from '@zxing/ngx-scanner';

import { IfDevDirective } from '../../../shared/directive/app-if-dev.directive';
import { MaterialModule } from '../../../shared/material/material.module';
import { NotificationService } from '../../../shared/snackbar/notification.service';
import { ScannerBaseComponent } from '../scanner-base.component';

@Component({
  selector: 'app-scan-code',
  imports: [MaterialModule, FormsModule, IfDevDirective, ZXingScannerModule],
  templateUrl: './scan-code.component.html',
  styleUrl: './scan-code.component.scss',
})
export class ScanCodeComponent extends ScannerBaseComponent implements OnInit {
  constructor(
    private notify: NotificationService,
    private dialogRef: MatDialogRef<ScanCodeComponent>,
  ) {
    super();
  }

  ngOnInit() {
    this.devMode = isDevMode();
    this.start();
  }

  async onScanSuccess(value: string): Promise<void> {
    if (this.scanCaptured) return;
    const ean = value?.trim();
    if (!ean) return;
    this.scanCaptured = true;
    await this.sleep(260);
    this.scanning = false;
    this.dialogRef.close(ean);
  }

  protected override onCameraPermissionDenied(): void {
    this.notify.error('Acces camera refuse.');
  }

  async submitManual() {
    const ean = this.manualEAN.trim();
    if (!ean) {
      this.notify.info('Entre un code-barres');
      return;
    }
    this.dialogRef.close(ean);
  }
}
