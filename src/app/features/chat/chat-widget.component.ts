import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { toObservable } from '@angular/core/rxjs-interop';
import { Observable, of } from 'rxjs';
import { switchMap, tap, shareReplay } from 'rxjs/operators';
import { MaterialModule } from '../../shared/material/material.module';
import { NotificationService } from '../../shared/snackbar/notification.service';
import { ChatService } from './chat.service';
import { PresenceService } from './presence.service';
import { ChatableUser, Conversation, Message, Presence } from './chat.models';

type View = 'list' | 'thread' | 'new-direct' | 'new-group';

@Component({
  selector: 'app-chat-widget',
  imports: [CommonModule, FormsModule, MaterialModule],
  templateUrl: './chat-widget.component.html',
  styleUrl: './chat-widget.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatWidgetComponent {
  private chat = inject(ChatService);
  private presence = inject(PresenceService);
  private notify = inject(NotificationService);

  @ViewChild('msgScroll') private msgScroll?: ElementRef<HTMLElement>;

  readonly open = signal(false);
  readonly view = signal<View>('list');
  readonly activeConvId = signal<string | null>(null);
  readonly busy = signal(false);

  // Composition de message / formulaires
  draft = '';
  groupTitle = '';
  readonly search = signal('');
  readonly allUsers = signal<ChatableUser[]>([]);
  readonly selectedMembers = signal<ChatableUser[]>([]);

  readonly conversations$ = this.chat.conversations$;
  readonly totalUnread$ = this.chat.totalUnread$;

  // shareReplay : un seul listener Firestore partagé par toutes les consommations
  // du template (l'en-tête + chaque | async dans la boucle des messages).
  readonly activeConv$: Observable<Conversation | undefined> = toObservable(this.activeConvId).pipe(
    switchMap((id) => (id ? this.chat.conversation$(id) : of(undefined))),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
  readonly messages$: Observable<Message[]> = toObservable(this.activeConvId).pipe(
    switchMap((id) => (id ? this.chat.messages$(id) : of([] as Message[]))),
    // Marque comme lu à chaque arrivée de message tant que le fil est ouvert
    // (sinon les messages reçus pendant la lecture laissent le badge non nul).
    tap((msgs) => {
      const id = this.activeConvId();
      if (id && msgs.length) void this.chat.markRead(id);
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
  readonly otherPresence$: Observable<Presence | null> = this.activeConv$.pipe(
    switchMap((conv) => {
      const uid = conv ? this.otherUid(conv) : null;
      return uid ? this.presence.presence$(uid) : of(null);
    }),
  );

  readonly filteredUsers = computed(() => {
    const term = this.search().trim().toLowerCase();
    const sel = new Set(this.selectedMembers().map((m) => m.uid));
    return this.allUsers().filter((u) => {
      if (sel.has(u.uid)) return false;
      if (!term) return true;
      return u.displayName.toLowerCase().includes(term);
    });
  });

  get myUid(): string | null {
    return this.chat.uid;
  }

  toggle(): void {
    this.open.update((v) => !v);
    if (this.open()) {
      this.view.set('list');
    }
  }

  /* ---------------- Navigation interne ---------------- */

  async openThread(convId: string): Promise<void> {
    this.activeConvId.set(convId);
    this.view.set('thread');
    await this.chat.markRead(convId);
    this.scrollToBottomSoon();
  }

  backToList(): void {
    this.view.set('list');
    this.activeConvId.set(null);
    this.draft = '';
  }

  async startNewDirect(): Promise<void> {
    this.view.set('new-direct');
    this.search.set('');
    await this.loadUsers();
  }

  async startNewGroup(): Promise<void> {
    this.view.set('new-group');
    this.search.set('');
    this.groupTitle = '';
    this.selectedMembers.set([]);
    await this.loadUsers();
  }

  private async loadUsers(): Promise<void> {
    if (this.allUsers().length) return;
    this.busy.set(true);
    try {
      this.allUsers.set(await this.chat.listChatableUsers());
    } catch (e) {
      this.notify.fromError(e, 'Chargement des utilisateurs impossible.');
    } finally {
      this.busy.set(false);
    }
  }

  /* ---------------- Actions ---------------- */

  async pickDirect(user: ChatableUser): Promise<void> {
    this.busy.set(true);
    try {
      const convId = await this.chat.openDirectConversation(user);
      await this.openThread(convId);
    } catch (e) {
      this.notify.fromError(e, 'Ouverture de la conversation impossible.');
    } finally {
      this.busy.set(false);
    }
  }

  toggleMember(user: ChatableUser): void {
    this.selectedMembers.update((list) =>
      list.some((m) => m.uid === user.uid)
        ? list.filter((m) => m.uid !== user.uid)
        : [...list, user],
    );
  }

  async confirmGroup(): Promise<void> {
    if (!this.groupTitle.trim() || this.selectedMembers().length === 0) return;
    this.busy.set(true);
    try {
      const convId = await this.chat.createGroup(this.groupTitle, this.selectedMembers());
      await this.openThread(convId);
    } catch (e) {
      this.notify.fromError(e, 'Création du groupe impossible.');
    } finally {
      this.busy.set(false);
    }
  }

  async send(): Promise<void> {
    const convId = this.activeConvId();
    const text = this.draft.trim();
    if (!convId || !text) return;
    this.draft = '';
    try {
      await this.chat.sendMessage(convId, text);
      this.scrollToBottomSoon();
    } catch (e) {
      this.draft = text;
      this.notify.fromError(e, 'Envoi impossible.');
    }
  }

  /* ---------------- Helpers d'affichage ---------------- */

  otherUid(conv: Conversation): string | null {
    const me = this.myUid;
    return conv.participants.find((p) => p !== me) ?? null;
  }

  convTitle(conv: Conversation): string {
    if (conv.type === 'group') return conv.title || 'Groupe';
    const uid = this.otherUid(conv);
    return (uid && conv.participantInfo?.[uid]?.displayName) || 'Conversation';
  }

  convInitials(conv: Conversation): string {
    return this.convTitle(conv)
      .split(/[ .@_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('');
  }

  unreadOf(conv: Conversation): number {
    const me = this.myUid;
    return (me && conv.unread?.[me]) || 0;
  }

  senderName(conv: Conversation | null | undefined, senderId: string): string {
    return conv?.participantInfo?.[senderId]?.displayName || 'Utilisateur';
  }

  /** Le dernier message m'appartient-il et a-t-il été lu par un autre ? */
  isSeen(conv: Conversation | null | undefined, message: Message): boolean {
    if (!conv || message.senderId !== this.myUid || !message.createdAt) return false;
    const others = conv.participants.filter((p) => p !== this.myUid);
    return others.some((uid) => {
      const lr = conv.lastRead?.[uid];
      return !!lr && lr.toMillis() >= message.createdAt!.toMillis();
    });
  }

  isMine(message: Message): boolean {
    return message.senderId === this.myUid;
  }

  userLabel(u: ChatableUser): string {
    return u.displayName;
  }

  trackConv = (_: number, c: Conversation) => c.id;
  trackMsg = (_: number, m: Message) => m.id;
  trackUser = (_: number, u: ChatableUser) => u.uid;

  private scrollToBottomSoon(): void {
    setTimeout(() => {
      const el = this.msgScroll?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    }, 80);
  }
}
