import type { HelperStatus, UserRole } from "@darori/contracts";

import type { DaroriPrismaClient } from "../../plugins/prisma.js";

export type UserStatus = "ACTIVE" | "DISABLED";

export interface AuthUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  helperStatus: HelperStatus | null;
}

export interface AuthSessionRecord {
  id: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  user: AuthUserRecord;
}

export interface CreateSessionInput {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  createSession(input: CreateSessionInput): Promise<{ id: string }>;
  findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null>;
  revokeSession(sessionId: string, revokedAt: Date): Promise<void>;
  touchSession(sessionId: string, lastSeenAt: Date): Promise<void>;
}

const userSelection = {
  id: true,
  email: true,
  passwordHash: true,
  name: true,
  role: true,
  status: true,
  helperProfile: { select: { helperStatus: true } },
} as const;

function toAuthUser(user: {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  helperProfile: { helperStatus: HelperStatus } | null;
}): AuthUserRecord {
  return {
    id: user.id,
    email: user.email,
    passwordHash: user.passwordHash,
    name: user.name,
    role: user.role,
    status: user.status,
    helperStatus: user.helperProfile?.helperStatus ?? null,
  };
}

export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: DaroriPrismaClient) {}

  async findUserByEmail(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email }, select: userSelection });
    return user ? toAuthUser(user) : null;
  }

  createSession(input: CreateSessionInput) {
    return this.prisma.session.create({
      data: input,
      select: { id: true },
    });
  }

  async findSessionByTokenHash(tokenHash: string) {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        tokenHash: true,
        expiresAt: true,
        revokedAt: true,
        user: { select: userSelection },
      },
    });
    if (!session) return null;
    return { ...session, user: toAuthUser(session.user) };
  }

  async revokeSession(sessionId: string, revokedAt: Date) {
    await this.prisma.session.update({ where: { id: sessionId }, data: { revokedAt } });
  }

  async touchSession(sessionId: string, lastSeenAt: Date) {
    await this.prisma.session.update({ where: { id: sessionId }, data: { lastSeenAt } });
  }
}
