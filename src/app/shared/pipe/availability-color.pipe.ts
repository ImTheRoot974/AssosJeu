import { Pipe, PipeTransform } from '@angular/core';

@Pipe({ name: 'availabilityColor', standalone: true })
export class AvailabilityColorPipe implements PipeTransform {
  transform(hasActiveLoan: boolean | null | undefined): 'primary' | 'accent' | 'warn' | undefined {
    if (hasActiveLoan == null) return undefined; // état neutre
    return hasActiveLoan ? 'warn' : 'primary';
  }
}
