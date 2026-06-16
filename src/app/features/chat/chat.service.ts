import { Injectable, inject, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { Auth, authState, User } from '@angular/fire/auth';
import {
  Firestore,
  collection,
  collectionData,
  doc,
  docData,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
} from '@angular/fire/firestore';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { Observable, combineLatest, of } from 'rxjs';
import { map, shareReplay, switchMap } from 'rxjs/operators';
import { ChatableUser, Conversation, Message, ParticipantInfo } from './chat.models';

@Injectable({ providedIn: 'root' })
export class ChatService {
  private injector = inject(EnvironmentInjector);
  private auth = inject(Auth);
  private db = inject(Firestore);
  private functions = inject(Functions);

  private readonly user$: Observable<User | null> = runInInjectionContext(this.injector, () =>
    authState(this.auth).pipe(shareReplay(1)),
  );

  /** Conversations de l'utilisateur, triées par activité récente. */
  readonly conversations$: Observable<Conversation[]> = this.user$.pipe(
    switchMap((u) => (u ? this.watchConversations(u.uid) : of([] as Conversation[]))),
    shareReplay(1),
  );

  /** Total de messages non-lus (pour le badge flottant). */
  readonly totalUnread$: Observable<number> = combineLatest([this.conversations$, this.user$]).pipe(
    map(([convs, u]) =>
      u ? convs.reduce((sum, c) => sum + (c.unread?.[u.uid] ?? 0), 0) : 0,
    ),
  );

  get uid(): string | null {
    return this.auth.currentUser?.uid ?? null;
  }

  private watchConversations(uid: string): Observable<Conversation[]> {
    return runInInjectionContext(this.injector, () => {
      const q = query(
        collection(this.db, 'conversations'),
        where('participants', 'array-contains', uid),
        orderBy('lastMessageAt', 'desc'),
      );
      return collectionData(q, { idField: 'id' }) as Observable<Conversation[]>;
    });
  }

  /** Messages d'une conversation, du plus ancien au plus récent. */
  messages$(convId: string): Observable<Message[]> {
    return runInInjectionContext(this.injector, () => {
      const q = query(
        collection(this.db, `conversations/${convId}/messages`),
        orderBy('createdAt', 'asc'),
      );
      return collectionData(q, { idField: 'id' }) as Observable<Message[]>;
    });
  }

  conversation$(convId: string): Observable<Conversation | undefined> {
    return runInInjectionContext(this.injector, () => {
      const ref = doc(this.db, 'conversations', convId);
      return docData(ref, { idField: 'id' }) as Observable<Conversation | undefined>;
    });
  }

  /** Liste des comptes contactables (Cloud Function). */
  async listChatableUsers(): Promise<ChatableUser[]> {
    const call = httpsCallable<void, { users: ChatableUser[] }>(
      this.functions,
      'listChatableUsers',
    );
    const res = await call();
    return res.data.users;
  }

  async sendMessage(convId: string, text: string): Promise<void> {
    const uid = this.uid;
    const value = text.trim();
    if (!uid || !value) return;
    await runInInjectionContext(this.injector, () =>
      addDoc(collection(this.db, `conversations/${convId}/messages`), {
        senderId: uid,
        text: value,
        createdAt: serverTimestamp(),
      }),
    );
  }

  /** Remet à zéro les non-lus + marque la date de lecture (pour le « Vu »). */
  async markRead(convId: string): Promise<void> {
    const uid = this.uid;
    if (!uid) return;
    await runInInjectionContext(this.injector, () =>
      updateDoc(doc(this.db, 'conversations', convId), {
        [`unread.${uid}`]: 0,
        [`lastRead.${uid}`]: serverTimestamp(),
      }),
    ).catch(() => undefined);
  }

  /** Récupère (ou crée) la conversation 1-à-1 avec un utilisateur. */
  async openDirectConversation(other: ChatableUser): Promise<string> {
    const me = this.auth.currentUser;
    if (!me) throw new Error('Non authentifié.');
    const convId = [me.uid, other.uid].sort().join('__');
    const ref = doc(this.db, 'conversations', convId);

    const snap = await runInInjectionContext(this.injector, () => getDoc(ref));
    if (!snap.exists()) {
      const participantInfo: Record<string, ParticipantInfo> = {
        [me.uid]: { displayName: this.nameOf(me) },
        [other.uid]: { displayName: other.displayName || other.email || 'Utilisateur' },
      };
      await runInInjectionContext(this.injector, () =>
        setDoc(ref, {
          type: 'direct',
          participants: [me.uid, other.uid],
          participantInfo,
          title: null,
          createdBy: me.uid,
          createdAt: serverTimestamp(),
          lastMessage: null,
          lastMessageAt: serverTimestamp(),
          lastSenderId: null,
          unread: { [me.uid]: 0, [other.uid]: 0 },
          lastRead: {},
        }),
      );
    }
    return convId;
  }

  /** Crée une conversation de groupe. */
  async createGroup(title: string, members: ChatableUser[]): Promise<string> {
    const me = this.auth.currentUser;
    if (!me) throw new Error('Non authentifié.');
    const participants = [me.uid, ...members.map((m) => m.uid)];
    const participantInfo: Record<string, ParticipantInfo> = {
      [me.uid]: { displayName: this.nameOf(me) },
    };
    const unread: Record<string, number> = { [me.uid]: 0 };
    for (const m of members) {
      participantInfo[m.uid] = { displayName: m.displayName || m.email || 'Utilisateur' };
      unread[m.uid] = 0;
    }

    const ref = await runInInjectionContext(this.injector, () =>
      addDoc(collection(this.db, 'conversations'), {
        type: 'group',
        participants,
        participantInfo,
        title: title.trim() || 'Groupe',
        createdBy: me.uid,
        createdAt: serverTimestamp(),
        lastMessage: null,
        lastMessageAt: serverTimestamp(),
        lastSenderId: null,
        unread,
        lastRead: {},
      }),
    );
    return ref.id;
  }

  private nameOf(user: User): string {
    return user.displayName?.trim() || user.email?.split('@')[0] || 'Utilisateur';
  }
}
