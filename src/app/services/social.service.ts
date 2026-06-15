import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import {
  Firestore,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  Unsubscribe,
} from '@angular/fire/firestore';
import { Auth, User, authState } from '@angular/fire/auth';
import { Functions, httpsCallableData } from '@angular/fire/functions';
import { firstValueFrom } from 'rxjs';

export type FriendSummary = {
  id: string;
  users: string[];
  createdAt?: unknown;
};

export type FriendProfile = {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  photoURL?: string | null;
};

export type FriendWithProfile = FriendSummary & {
  friendUid: string;
  profile?: FriendProfile | null;
};

export type FriendRequestStatus = 'pending' | 'accepted' | 'declined';

export type FriendRequest = {
  id: string;
  fromUid: string;
  toUid: string;
  users: string[];
  status: FriendRequestStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
  respondedAt?: unknown;
};

export type FriendRequestWithProfile = FriendRequest & {
  profile?: FriendProfile | null;
};

@Injectable({ providedIn: 'root' })
export class SocialService {
  private db = inject(Firestore);
  private auth = inject(Auth);
  private fx = inject(Functions);
  private injector = inject(EnvironmentInjector);

  private profileCache = new Map<string, FriendProfile | null>();

  invalidateProfileCache(): void {
    this.profileCache.clear();
  }

  private inCtx<T>(fn: () => Promise<T>): Promise<T> {
    return runInInjectionContext(this.injector, fn);
  }

  async currentUser(): Promise<User | null> {
    return this.inCtx(() => firstValueFrom(authState(this.auth)));
  }

  async upsertMyProfile(): Promise<User | null> {
    const user = await this.currentUser();
    if (!user) return null;

    await this.inCtx(() =>
      setDoc(
        doc(this.db, 'users', user.uid),
        {
          uid: user.uid,
          displayName: user.displayName ?? null,
          email: user.email ?? null,
          photoURL: user.photoURL ?? null,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ),
    );

    return user;
  }

  friendPayload(uid: string): string {
    return `ludobox:add-friend:${uid}`;
  }

  async addFriendByUid(friendUid: string): Promise<{ status?: string }> {
    return this.inCtx(async () => {
      const call = httpsCallableData<{ friendUid: string }, { ok: true; status?: string }>(
        this.fx,
        'addFriendByUid',
      );
      return await firstValueFrom(call({ friendUid }));
    });
  }

  async acceptFriendRequest(requestId: string): Promise<void> {
    await this.inCtx(async () => {
      const call = httpsCallableData<{ requestId: string }, { ok: true }>(
        this.fx,
        'acceptFriendRequest',
      );
      await firstValueFrom(call({ requestId }));
    });
  }

  async declineFriendRequest(requestId: string): Promise<void> {
    await this.inCtx(async () => {
      const call = httpsCallableData<{ requestId: string }, { ok: true }>(
        this.fx,
        'declineFriendRequest',
      );
      await firstValueFrom(call({ requestId }));
    });
  }

  async myFriends(): Promise<FriendWithProfile[]> {
    const user = await this.currentUser();
    if (!user) return [];

    return this.inCtx(async () => {
      const q = query(
        collection(this.db, 'friendships'),
        where('users', 'array-contains', user.uid),
      );
      const snap = await getDocs(q);
      const friendships = snap.docs.map((d) => {
        const friendship = { id: d.id, ...(d.data() as Omit<FriendSummary, 'id'>) };
        const friendUid = friendship.users.find((uid) => uid !== user.uid) ?? '';
        return { ...friendship, friendUid };
      });

      return Promise.all(
        friendships.map(async (friendship) => ({
          ...friendship,
          profile: await this.profileByUid(friendship.friendUid),
        })),
      );
    });
  }

  async watchMyFriends(callback: (friends: FriendWithProfile[]) => void): Promise<Unsubscribe> {
    const user = await this.currentUser();
    if (!user) return () => undefined;

    return this.inCtx(async () => {
      const q = query(
        collection(this.db, 'friendships'),
        where('users', 'array-contains', user.uid),
      );
      return onSnapshot(q, async (snap) => {
        const friendships = snap.docs.map((d) => {
          const friendship = { id: d.id, ...(d.data() as Omit<FriendSummary, 'id'>) };
          const friendUid = friendship.users.find((uid) => uid !== user.uid) ?? '';
          return { ...friendship, friendUid };
        });

        const withProfiles = await Promise.all(
          friendships.map(async (friendship) => ({
            ...friendship,
            profile: await this.profileByUid(friendship.friendUid),
          })),
        );
        callback(withProfiles);
      });
    });
  }

  async watchIncomingFriendRequests(
    callback: (requests: FriendRequestWithProfile[]) => void,
  ): Promise<Unsubscribe> {
    const user = await this.currentUser();
    if (!user) return () => undefined;

    return this.inCtx(async () => {
      const q = query(
        collection(this.db, 'friendRequests'),
        where('users', 'array-contains', user.uid),
      );
      return onSnapshot(q, async (snap) => {
        const requests = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }))
          .filter((request) => request.toUid === user.uid && request.status === 'pending');

        const withProfiles = await Promise.all(
          requests.map(async (request) => ({
            ...request,
            profile: await this.profileByUid(request.fromUid),
          })),
        );
        callback(withProfiles);
      });
    });
  }

  async profileByUid(uid: string): Promise<FriendProfile | null> {
    if (!uid) return null;
    if (this.profileCache.has(uid)) return this.profileCache.get(uid) ?? null;
    const snap = await getDoc(doc(this.db, 'users', uid));
    const profile = snap.exists() ? (snap.data() as FriendProfile) : null;
    this.profileCache.set(uid, profile);
    return profile;
  }
}
