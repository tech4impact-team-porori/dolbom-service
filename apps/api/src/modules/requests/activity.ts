import type { HelperActivityLog, ManualActivity } from "@darori/contracts";
import type { Prisma } from "@prisma/client";

import { AppError } from "../../lib/errors.js";
import type { DaroriPrismaClient } from "../../plugins/prisma.js";
import { createPhotoStore, reencodePhoto, type PhotoStore } from "./photos.js";
import { actions, lockedVisit, memberLinkPairs, summary, visitRelations, visitScope, type Actor } from "./visits.js";

const logFields = {
  ...visitRelations().activityLog.select,
  id: true, locationText: true, participantCount: true, content: true, notes: true, reviewNote: true,
  photos: { select: { id: true } },
} as const;

type Log = Prisma.ActivityLogGetPayload<{ select: typeof logFields }>;

function helperLog(log: Log): HelperActivityLog {
  return {
    id: log.id, status: log.status, activityType: log.activityType,
    startTime: log.startTime.toISOString(), endTime: log.endTime.toISOString(),
    locationText: log.locationText, participantCount: log.participantCount,
    content: log.content, notes: log.notes, reviewNote: log.reviewNote,
    photoIds: log.photos.map(photo => photo.id), updatedAt: log.updatedAt.toISOString(),
  };
}

export async function activityWorkspace(db: DaroriPrismaClient, actor: Actor, id: string) {
  const pairs = actor.role === "REQUESTER" ? await memberLinkPairs(db, actor.id) : [];
  const row = await db.helpRequest.findFirst({
    where: { id, ...visitScope(actor, pairs) },
    include: { ...visitRelations(), activityLog: { select: logFields } },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Visit not found.");
  if (row.status !== "COMPLETED") {
    throw new AppError(409, "CONFLICT", "Finish the visit first.", "ACTIVITY_LOG_NOT_EDITABLE");
  }
  return { visit: summary(row, actor.role), log: row.activityLog && helperLog(row.activityLog) };
}

function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)));
}

export async function recordActivity(
  db: DaroriPrismaClient, actor: Actor, id: string, input: ManualActivity, draft: boolean,
  store: PhotoStore = createPhotoStore(),
) {
  const photo = input.photo === undefined || input.photo === null ? undefined : await reencodePhoto(input.photo);
  const result = await db.$transaction(async tx => {
    const row = await lockedVisit(tx, actor, id);
    if (!row.helperId || !actions(row, actor.role).includes("WRITE_LOG")) {
      throw new AppError(409, "CONFLICT", "Report is not editable.", "ACTIVITY_LOG_NOT_EDITABLE");
    }
    if (row.activityLog?.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new AppError(409, "CONFLICT", "Reload the current report.", "ACTIVITY_LOG_CHANGED");
    }
    const verification = await tx.activityVerification.findUnique({ where: { requestId: id } });
    // Verified server-side times win over manual entry only when a GPS start
    // was captured; manual fallbacks keep the helper-entered times.
    const gpsStarted = Boolean(verification?.startedAt);
    const startTime = verification?.startedAt ?? new Date(input.startTime);
    const endTime = gpsStarted && verification?.endedAt && !verification.manuallyCompleted ? verification.endedAt : new Date(input.endTime);
    if (!(startTime.getTime() < endTime.getTime())) {
      throw new AppError(400, "VALIDATION_ERROR", "End time must be after the start time.");
    }
    if (endTime.getTime() > Date.now()) {
      throw new AppError(400, "VALIDATION_ERROR", "Actual times cannot be in the future.");
    }
    // Existing settlement queries use UTC midnight as a date key, not an instant.
    const activityDate = new Date(startTime.getTime() + 9 * 3_600_000);
    activityDate.setUTCHours(0, 0, 0, 0);
    const startLat = verification?.startLat === null || verification?.startLat === undefined
      ? null : Number(verification.startLat);
    const startLng = verification?.startLng === null || verification?.startLng === undefined
      ? null : Number(verification.startLng);
    const endLat = verification?.endLat === null || verification?.endLat === undefined
      ? null : Number(verification.endLat);
    const endLng = verification?.endLng === null || verification?.endLng === undefined
      ? null : Number(verification.endLng);
    const gps = verification?.startedAt && startLat !== null && startLng !== null
      ? {
          gpsStartLat: startLat, gpsStartLng: startLng, gpsStartAt: verification.startedAt,
          ...(verification.endedAt && endLat !== null && endLng !== null
            ? {
                gpsEndLat: endLat, gpsEndLng: endLng, gpsEndAt: verification.endedAt,
                gpsDistanceMeters: haversineMeters({ lat: startLat, lng: startLng }, { lat: endLat, lng: endLng }),
              }
            : {}),
        }
      : {};
    const fields = {
      activityDate, startTime, endTime, activityType: input.activityType, participantCount: input.participantCount,
      locationText: input.locationText || null, content: input.content, notes: input.notes || null,
      status: draft ? "DRAFT" : "PENDING_REVIEW",
      isManual: !gpsStarted || Boolean(verification?.manuallyCompleted),
      // Only brand-new explicit submissions are shared with the family.
      familyShared: !draft && input.familyShared === true,
      submittedAt: draft ? null : new Date(),
      ...gps,
      ...(!draft && { reviewedAt: null, reviewedByUserId: null, reviewNote: null }),
    } satisfies Prisma.ActivityLogUncheckedUpdateInput;
    const log = await tx.activityLog.upsert({
      where: { requestId: id },
      create: { ...fields, requestId: id, helperId: row.helperId, recipientId: row.recipientId, careType: row.careType },
      update: fields,
      select: logFields,
    });
    // A single bounded photo per report: omitted preserves, null removes, a value replaces.
    let replacedKeys: string[] = [];
    if (input.photo === null) {
      const existing = await tx.activityPhoto.findMany({ where: { activityLogId: log.id }, select: { id: true, storageKey: true } });
      if (existing.length) {
        await tx.activityPhoto.deleteMany({ where: { id: { in: existing.map(p => p.id) } } });
        replacedKeys = existing.map(p => p.storageKey);
      }
    }
    if (photo) {
      const saved = await store.saveJpeg(photo);
      const existing = await tx.activityPhoto.findMany({ where: { activityLogId: log.id }, select: { id: true, storageKey: true } });
      try {
        await tx.activityPhoto.create({
          data: { activityLogId: log.id, storageKey: saved.storageKey, contentType: "image/jpeg", byteSize: saved.byteSize },
        });
      } catch (error) {
        try {
          await store.remove(saved.storageKey);
        } catch {
          // Best-effort orphan cleanup only; preserve the original database error.
        }
        throw error;
      }
      if (existing.length) {
        await tx.activityPhoto.deleteMany({ where: { id: { in: existing.map(p => p.id) } } });
        replacedKeys = existing.map(p => p.storageKey);
      }
    }
    const fresh = await tx.activityLog.findUniqueOrThrow({ where: { id: log.id }, select: logFields });
    return { log: fresh, replacedKeys };
  });
  for (const key of result.replacedKeys) {
    try {
      await store.remove(key);
    } catch {
      console.warn("Photo orphan cleanup failed.");
    }
  }
  return helperLog(result.log);
}
