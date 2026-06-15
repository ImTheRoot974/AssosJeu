import { Pipe, PipeTransform } from '@angular/core';

@Pipe({ name: 'availabilityLabel', standalone: true })
export class AvailabilityLabelPipe implements PipeTransform {
  transform(hasActiveLoan: boolean | null | undefined): string {
    if (hasActiveLoan == null) return 'Vérification…';
    return hasActiveLoan ? 'En prêt' : 'Disponible';
  }
}
