import { Directive, OnDestroy } from '@angular/core';
import { BarcodeFormat } from '@zxing/library';

/**
 * Classe de base partagée entre ScanModeComponent et ScanCodeComponent.
 * Centralise la configuration du scanner ZXing, la gestion caméra/torche
 * et les utilitaires communs.
 */
@Directive()
export abstract class ScannerBaseComponent implements OnDestroy {
  scanning = false;
  scanCaptured = false;
  hasTorch = false;
  torchEnabled = false;
  selectedDevice?: MediaDeviceInfo;

  readonly scannerFormats = [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.ITF,
    BarcodeFormat.QR_CODE,
  ];

  readonly videoConstraints: MediaTrackConstraints = {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };

  devMode = false;
  manualEAN = '';

  start(): void {
    this.scanCaptured = false;
    this.scanning = true;
  }

  stop(): void {
    this.scanning = false;
    this.scanCaptured = false;
    this.torchEnabled = false;
  }

  toggleTorch(): void {
    if (!this.hasTorch) return;
    this.torchEnabled = !this.torchEnabled;
  }

  onCamerasFound(devices: MediaDeviceInfo[]): void {
    if (!devices.length) return;
    this.selectedDevice = devices.find((d) => /back|rear|environment/i.test(d.label)) ?? devices[0];
  }

  onPermissionResponse(granted: boolean): void {
    if (!granted) {
      this.scanning = false;
      this.onCameraPermissionDenied();
    }
  }

  onTorchCompatible(compatible: boolean): void {
    this.hasTorch = compatible;
    if (!compatible) this.torchEnabled = false;
  }

  /** Appelé quand la permission caméra est refusée — à surcharger si besoin. */
  protected onCameraPermissionDenied(): void {}

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  ngOnDestroy(): void {
    this.stop();
  }
}
