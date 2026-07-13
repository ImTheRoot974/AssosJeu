import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-home',
  imports: [],
  template: `
    <section class="home">
      <h1>AssosJeu</h1>
      <p>Bienvenue. L’application est en cours de construction.</p>
    </section>
  `,
  styles: [
    `
      .home {
        max-width: 720px;
        margin: 2rem auto;
        padding: 1rem;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent {}
