import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { Auth, authState } from '@angular/fire/auth';
import { HeaderComponent } from './core/header/header.component';
import { PwaUpdateService } from './core/pwa-update.service';
import { PresenceService } from './features/chat/presence.service';
import { ChatWidgetComponent } from './features/chat/chat-widget.component';

@Component({
  selector: 'app-root',
  imports: [CommonModule, RouterOutlet, HeaderComponent, ChatWidgetComponent],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
})
export class AppComponent implements OnInit {
  private auth = inject(Auth);
  private presence = inject(PresenceService);

  /** Affiche le widget de messagerie uniquement une fois connecté. */
  readonly isLoggedIn$ = authState(this.auth);

  constructor(pwaUpdate: PwaUpdateService) {
    pwaUpdate.init();
  }

  ngOnInit(): void {
    this.auth.onAuthStateChanged((u) => {
      if (u) this.presence.goOnline(u.uid);
    });
  }
}
