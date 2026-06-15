import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  inject,
  signal,
} from '@angular/core';

import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDividerModule } from '@angular/material/divider';

import { GameData } from '../../../shared/model/game.model';
import { ScanCodeComponent } from '../../scan/scan-code/scan-code.component';
import { MatDialog } from '@angular/material/dialog';
import { toSignal } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map, startWith, Subject, takeUntil } from 'rxjs';
import { ImagePreviewDialogComponent } from './image-preview-dialog.component';

/* -------- Validators -------- */
function playersRangeValidator(group: AbstractControl): ValidationErrors | null {
  const min = group.get('playersMin')?.value;
  const max = group.get('playersMax')?.value;
  if (min == null || max == null) return null;
  return Number(min) <= Number(max) ? null : { playersRange: true };
}
function digitsOnlyValidator(ctrl: AbstractControl): ValidationErrors | null {
  const v = (ctrl.value ?? '').toString().trim();
  if (!v) return null;
  return /^\d+$/.test(v) ? null : { digitsOnly: true };
}

@Component({
  selector: 'app-game-editor',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatChipsModule,
    MatIconModule,
    MatButtonModule,
    MatTooltipModule,
    MatDividerModule
],
  templateUrl: './game-editor.component.html',
  styleUrls: ['./game-editor.component.scss'],
})
export class GameEditorComponent implements OnInit, OnChanges, OnDestroy {
  private fb = inject(FormBuilder);
  private dialog = inject(MatDialog);
  private bo = inject(BreakpointObserver);
  private readonly mobileQueries = [Breakpoints.XSmall, Breakpoints.Handset];

  isMobile = toSignal(
    this.bo.observe(this.mobileQueries).pipe(
      map((r) => r.matches),
      startWith(this.bo.isMatched(this.mobileQueries)),
      distinctUntilChanged()
    ),
    { initialValue: this.bo.isMatched(this.mobileQueries) }
  );

  private _patching = false;
  private destroy$ = new Subject<void>();

  /** Valeur initiale à éditer (facultative). */
  @Input() value?: GameData | null;

  /** Label du bouton d’action. */
  @Input() submitLabel = 'Enregistrer';

  @Input() title = 'Vérifier & compléter';

  /** État chargement (désactive le bouton). */
  @Input() loading = false;

  /** Émet à chaque modification de valeur (utile pour un live-preview). */
  @Output() valueChange = new EventEmitter<GameData>();

  /** Émet quand l’utilisateur valide le formulaire (form OK). */
  @Output() save = new EventEmitter<GameData>();

  /** Émet quand l’utilisateur souhaite annuler. */
  @Output() cancel = new EventEmitter<void>();

  formReady = signal(false);
  form: FormGroup = this.fb.group(
    {
      title: ['', [Validators.required, Validators.minLength(2)]],
      year: [
        null as number | null,
        [Validators.min(1900), Validators.max(new Date().getFullYear() + 1)],
      ],
      ean: ['', [digitsOnlyValidator, Validators.minLength(8), Validators.maxLength(14)]],
      bggId: [''],
      description: [''],
      playersMin: [
        null as number | null,
        [Validators.required, Validators.min(1), Validators.max(99)],
      ],
      playersMax: [
        null as number | null,
        [Validators.required, Validators.min(1), Validators.max(99)],
      ],
      age: [''],
      playtime: [''],
      authors: this.fb.array<FormControl<string>>([]),
      designers: this.fb.array<FormControl<string>>([]),
      publishers: this.fb.array<FormControl<string>>([]),
      images: this.fb.array<FormControl<string>>([]),
      url: this.fb.array<FormControl<string>>([]),
    },
    { validators: [playersRangeValidator] }
  );

  // preview image signal (première image par défaut)
  mainImage = signal<string | null>(null);

  ngOnInit(): void {
    this.buildForm();

    this.form.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this._patching) return; // ← coupe l’écho
      this.valueChange.emit(this.toGameData());
    });

    if (this.value) this.patchFromGame(this.value);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['value'] && this.form) {
      this._patching = true;
      this.clearAllArrays(); // modifie le form → protégé par _patching
      if (this.value) this.patchFromGame(this.value);
      else this.form.reset(this.getDefaultFormValue(), { emitEvent: false });
      this._patching = false;
    }
    queueMicrotask(() => this.formReady.set(true));
  }

  /* -------- Form helpers -------- */
  private buildForm() {
    this.form = this.fb.group(
      {
        title: ['', [Validators.required, Validators.minLength(2)]],
        year: [
          null as number | null,
          [Validators.min(1900), Validators.max(new Date().getFullYear() + 1)],
        ],
        ean: ['', [digitsOnlyValidator, Validators.minLength(8), Validators.maxLength(14)]],
        bggId: [''],
        description: [''],
        playersMin: [
          null as number | null,
          [Validators.required, Validators.min(1), Validators.max(99)],
        ],
        playersMax: [
          null as number | null,
          [Validators.required, Validators.min(1), Validators.max(99)],
        ],
        age: [''],
        playtime: [''],
        authors: this.fb.array<FormControl<string>>([]),
        designers: this.fb.array<FormControl<string>>([]),
        publishers: this.fb.array<FormControl<string>>([]),
        images: this.fb.array<FormControl<string>>([]),
        url: this.fb.array<FormControl<string>>([]),
      },
      { validators: [playersRangeValidator] }
    );
  }

  private getDefaultFormValue() {
    return {
      title: '',
      year: null,
      ean: '',
      bggId: '',
      description: '',
      playersMin: null,
      playersMax: null,
      age: '',
      playtime: '',
    };
  }

  get authorsFA() {
    return this.form.get('authors') as FormArray<FormControl<string>>;
  }
  get designersFA() {
    return this.form.get('designers') as FormArray<FormControl<string>>;
  }
  get publishersFA() {
    return this.form.get('publishers') as FormArray<FormControl<string>>;
  }
  get imagesFA() {
    return this.form.get('images') as FormArray<FormControl<string>>;
  }
  get urlsFA() {
    return this.form.get('url') as FormArray<FormControl<string>>;
  }

  private clearAllArrays() {
    [this.authorsFA, this.designersFA, this.publishersFA, this.imagesFA, this.urlsFA].forEach(
      (fa) => fa.clear()
    );
  }

  addToFA(fa: FormArray<FormControl<string>>, value: string) {
    const v = (value ?? '').trim();
    if (!v) return;
    if (!fa.value.includes(v)) {
      fa.push(this.fb.nonNullable.control(v));
    }
  }
  removeFromFA(fa: FormArray<FormControl<string>>, index: number) {
    fa.removeAt(index);
    if (fa === this.imagesFA) this.updateMainImage();
  }

  onChipAdd(event: MatChipInputEvent, fa: FormArray<FormControl<string>>) {
    const value = (event.value || '').trim();
    this.addToFA(fa, value);
    event.chipInput!.clear();
  }

  patchFromGame(g: GameData) {
    this._patching = true;

    this.form.patchValue({
      title: g.title ?? '',
      year: g.year ?? null,
      ean: g.ean ?? '',
      bggId: g.bggId ?? '',
      description: g.description ?? '',
      playersMin: g.playersMin ?? null,
      playersMax: g.playersMax ?? null,
      age: g.age ?? '',
      playtime: g.playtime ?? '',
    });

    for (const a of g.authors ?? []) this.addToFA(this.authorsFA, a);
    for (const d of g.designers ?? []) this.addToFA(this.designersFA, d);
    for (const p of g.publishers ?? []) this.addToFA(this.publishersFA, p);
    for (const i of g.images ?? []) this.addToFA(this.imagesFA, i);
    for (const u of g.url ?? []) this.addToFA(this.urlsFA, u);

    queueMicrotask(() => this.updateMainImage());

    this._patching = false;
  }

  updateMainImage() {
    const first = this.imagesFA.value?.[0] ?? null;
    this.mainImage.set(first && first.startsWith('http') ? first : null);
  }

  openImagePreview(url: string): void {
    if (!url || !/^https?:\/\//i.test(url)) return;
    this.mainImage.set(url);
    this.dialog.open(ImagePreviewDialogComponent, {
      data: { url },
      width: '760px',
      maxWidth: '94vw',
      autoFocus: false,
      restoreFocus: false,
    });
  }

  toGameData(): GameData {
    const v = this.form.value;
    return {
      id: '',
      title: v.title?.trim(),
      year: v.year ? Number(v.year) : undefined,
      ean: v.ean?.toString().trim() || undefined,
      bggId: v.bggId?.toString().trim() || undefined,
      description: v.description?.toString().trim() || undefined,
      playersMin: v.playersMin != null ? Number(v.playersMin) : undefined,
      playersMax: v.playersMax != null ? Number(v.playersMax) : undefined,
      age: v.age?.toString().trim() || undefined,
      playtime: v.playtime?.toString().trim() || undefined,
      authors: this.authorsFA.length ? this.authorsFA.value : undefined,
      designers: this.designersFA.length ? this.designersFA.value : undefined,
      publishers: this.publishersFA.length ? this.publishersFA.value : undefined,
      images: this.imagesFA.length ? this.imagesFA.value : undefined,
      url: this.urlsFA.length ? this.urlsFA.value : undefined,
    };
  }

  openScanCode(): void {
    const ref = this.dialog.open(ScanCodeComponent, {
      width: '360px',
      autoFocus: false,
    });
    ref.afterClosed().subscribe((ean: string) => {
      if (!ean) return;
      this.form.get('ean')?.setValue(ean);
    });
  }

  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.save.emit(this.toGameData());
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
