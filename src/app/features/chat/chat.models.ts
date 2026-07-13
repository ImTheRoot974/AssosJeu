import { Timestamp } from '@angular/fire/firestore';

export type ConversationType = 'direct' | 'group';

export interface ParticipantInfo {
  displayName: string | null;
}

export interface Conversation {
  id: string;
  type: ConversationType;
  participants: string[];
  participantInfo: Record<string, ParticipantInfo>;
  title?: string | null;
  createdBy: string;
  createdAt: Timestamp | null;
  lastMessage: string | null;
  lastMessageAt: Timestamp | null;
  lastSenderId: string | null;
  unread: Record<string, number>;
  lastRead: Record<string, Timestamp>;
}

export interface Message {
  id: string;
  senderId: string;
  text: string;
  createdAt: Timestamp | null;
}

export interface ChatableUser {
  uid: string;
  // Résolu côté serveur (jamais null) ; l'email n'est plus exposé (PII).
  displayName: string;
}

export type PresenceState = 'online' | 'offline';

export interface Presence {
  state: PresenceState;
  lastChanged: number;
}
