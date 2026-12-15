import { randomInt } from "node:crypto";
import type { LinkRequester, UnlinkRequester } from "@darori/contracts";

import { AppError } from "../../lib/errors.js";
import { hashSessionToken } from "../../lib/session-token.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import { lockRecipient } from "../requests/visits.js";

export async function issueLinkCode(db: DaroriPrismaClient, userId: string) {
  const code = randomInt(1_000_000_000).toString().padStart(9, "0");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const data = { linkCodeHash: hashSessionToken(code), linkCodeExpiresAt: expiresAt };
  await db.requesterProfile.upsert({ where: { userId }, update: data, create: { userId, ...data } });
  return { code, expiresAt: expiresAt.toISOString() };
}

export async function linkContact(
  db: DaroriPrismaClient, recipientId: string, adminId: string, input: LinkRequester | UnlinkRequester,
) {
  await db.$transaction(async tx => {
    await lockRecipient(tx, recipientId);
    const recipient = await tx.recipient.findUnique({ where: { id: recipientId } });
    if (!recipient) throw new AppError(404, "NOT_FOUND", "Recipient not found.");
    if ("userId" in input) {
      if (recipient.requesterUserId !== input.userId) {
        throw new AppError(409, "CONFLICT", "Contact changed.", "CONTACT_CHANGED");
      }
      // Keep old bookings tied to their original contact, never to a successor.
      await tx.recipient.update({
        where: { id: recipientId }, data: { requesterUserId: null, linkedByUserId: null },
      });
      // Household edges are bound to the current primary and die with the unlink.
      await tx.householdLink.updateMany({
        where: { recipientId, status: { in: ["PENDING", "APPROVED"] } },
        data: { status: "REVOKED", decidedAt: new Date() },
      });
      await tx.householdInvite.deleteMany({ where: { recipientId } });
      return;
    }
    if (recipient.archivedAt) throw new AppError(409, "CONFLICT", "Archived recipient.", "RECIPIENT_ARCHIVED");
    if (recipient.requesterUserId) throw new AppError(409, "CONFLICT", "Contact changed.", "CONTACT_CHANGED");
    const [profile] = await tx.requesterProfile.updateManyAndReturn({
      where: {
        linkCodeHash: hashSessionToken(input.code), linkCodeExpiresAt: { gt: new Date() },
        user: { status: "ACTIVE", role: "REQUESTER" },
      },
      data: { linkCodeHash: null, linkCodeExpiresAt: null },
      select: { userId: true },
    });
    if (!profile) throw new AppError(409, "CONFLICT", "Invalid or expired code.", "LINK_CODE_INVALID");
    await tx.recipient.update({
      where: { id: recipientId }, data: { requesterUserId: profile.userId, linkedByUserId: adminId },
    });
    await tx.helpRequest.updateMany({
      where: { recipientId, requesterUserId: null, recordedBy: { role: "ADMIN" } },
      data: { requesterUserId: profile.userId },
    });
  });
}
