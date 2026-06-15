import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { MaterialModule } from '../material/material.module';

@Component({
  selector: 'app-operation-loader',
  standalone: true,
  imports: [MaterialModule],
  templateUrl: './operation-loader.component.html',
  styleUrl: './operation-loader.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OperationLoaderComponent {
  @Input() show = false;
  @Input() message = 'Action en cours...';
}
