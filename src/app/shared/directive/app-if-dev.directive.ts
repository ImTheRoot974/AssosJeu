import {
  Directive,
  Input,
  TemplateRef,
  ViewContainerRef,
  OnInit,
  OnDestroy,
  isDevMode,
} from '@angular/core';

@Directive({
  selector: '[appIfDev]',
  standalone: true,
})
export class IfDevDirective implements OnInit, OnDestroy {
  private hasView = false;
  private explicit?: boolean;

  @Input('appIfDev')
  set appIfDev(val: boolean | '' | null | undefined) {
    this.explicit = val === '' || val == null ? true : !!val;
    this.update();
  }

  constructor(private tpl: TemplateRef<any>, private vcr: ViewContainerRef) {}

  ngOnInit(): void {
    this.update();
  }

  ngOnDestroy(): void {
    this.vcr.clear();
    this.hasView = false;
  }

  private update(): void {
    const wantsShow = this.explicit ?? true;
    const shouldShow = wantsShow && isDevMode();

    if (shouldShow && !this.hasView) {
      this.vcr.createEmbeddedView(this.tpl);
      this.hasView = true;
    } else if (!shouldShow && this.hasView) {
      this.vcr.clear();
      this.hasView = false;
    }
  }
}
