import type { ClientUserEntity } from './entities/client-user.entity';
import type { UserStatus } from './enums/user-status.enum';
export interface ClientProfileView {
  userId: string; username: string | null; nickname: string | null; avatar: string | null;
  email: string | null; emailSource: 'platform' | 'provider' | null; emailVerified: boolean | null;
  phone: string | null; phoneSource: 'platform' | 'provider' | null; phoneVerified: boolean | null;
  status: UserStatus; createdAt: Date;
}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
/** Display projection only. Profile flags are never identity-linking or authorization proofs. */
export function projectClientProfile(user: ClientUserEntity, snapshot: Record<string, unknown> = {}): ClientProfileView {
  const email = text(snapshot.email), phone = text(snapshot.phone);
  return { userId: user.userId, username: user.username, nickname: user.nickname || text(snapshot.displayName) || text(snapshot.username),
    avatar: user.avatar || text(snapshot.avatar), email: user.email || email,
    emailSource: user.email ? 'platform' : email ? 'provider' : null, emailVerified: user.email ? null : email ? snapshot.emailVerified === true : null,
    phone: user.phone || phone, phoneSource: user.phone ? 'platform' : phone ? 'provider' : null, phoneVerified: user.phone ? null : phone ? snapshot.phoneVerified === true : null,
    status: user.status, createdAt: user.createdAt };
}
