import { describe, expect, it } from "vitest";

import {
  ActivityLogStatusSchema,
  AdminRecipientSchema,
  ApprovedActivitySchema,
  ApproveActivityLogRequestSchema,
  CallbackCancellationSchema,
  CareTypeSchema,
  CreateAdminRecipientHelpRequestSchema,
  CreateVisitSchema,
  ErrorResponseSchema,
  LinkRequesterSchema,
  LoginRequestSchema,
  PublicUserSchema,
  RejectActivityLogRequestSchema,
  RequestStatusSchema,
  SettlementStatusSchema,
  SubmitActivityLogSchema,
  UserRoleSchema,
} from "../src/index.js";

describe("public API contracts", () => {
  it("accepts a recipient choice, but not a caller-supplied manager, recorder or status", () => {
    const form = {
      recipientId: "10000000-0000-4000-8000-000000000001",
      careType: "PICKUP", requestedFor: "2030-06-01T02:00:00Z", exactTimeRequired: true, notes: " gate ",
    };
    expect(CreateVisitSchema.parse(form).notes).toBe("gate");
    for (const extra of [{ helperId: form.recipientId }, { recordedByUserId: form.recipientId }, { status: "CONFIRMED" }]) {
      expect(CreateVisitSchema.safeParse({ ...form, ...extra }).success).toBe(false);
    }
  });

  it("carries scheduling conflicts through the client error envelope", () => {
    const error = { code: "CONFLICT", reason: "EXACT_TIME_CHANGE_FORBIDDEN", message: "Fixed time" };
    expect(ErrorResponseSchema.safeParse({ error }).success).toBe(true);
  });

  it("keeps old categories readable without accepting them for new app or phone bookings", () => {
    const booking = { requestedFor: "2030-06-01T02:00:00Z", exactTimeRequired: false };
    for (const schema of [CreateVisitSchema, CreateAdminRecipientHelpRequestSchema]) {
      for (const careType of ["PICKUP", "HOSPITAL_RIDE", "COMPANIONSHIP", "HOME_HELP", "MEAL_SUPPORT", "OTHER"]) {
        expect(schema.safeParse({ ...booking, careType }).success).toBe(true);
      }
      for (const careType of ["GENERAL", "COMMUNITY", "EMERGENCY"]) {
        expect(CareTypeSchema.safeParse(careType).success).toBe(true);
        expect(schema.safeParse({ ...booking, careType }).success).toBe(false);
      }
    }
  });

  it("takes a manual report, not a request type, location evidence, identity or review decision", () => {
    const form = {
      startTime: "2025-12-31T15:05:00.000Z", endTime: "2025-12-31T15:35:00.000Z",
      activityType: "PICKUP", participantCount: 1, content: "  귀가 동행  ",
    };
    for (const activityType of ["GENERAL", "PICKUP", "COMMUNITY", "EMERGENCY", "OTHER"]) {
      expect(SubmitActivityLogSchema.parse({ ...form, activityType }).content).toBe("귀가 동행");
    }
    for (const extra of [
      { content: "  " }, { startTime: form.endTime }, { endTime: "2025-12-30T10:00:00Z" }, { participantCount: 0 },
      { activityType: "HOSPITAL_RIDE" }, { careType: "PICKUP" }, { gpsStart: {} }, { photos: [] }, { isManual: false },
      { helperId: "another" }, { status: "APPROVED" }, { reviewedByUserId: "someone" }, { unknownField: true },
    ]) {
      expect(SubmitActivityLogSchema.safeParse({ ...form, ...extra }).success).toBe(false);
    }
    expect(ApprovedActivitySchema.safeParse(form).success).toBe(false);
  });

  it("distinguishes in-person linking from a phone confirmation and limits staff decisions to a reason", () => {
    const code = "001234567";
    expect(LinkRequesterSchema.safeParse({ code, verifiedInPerson: true }).success).toBe(true);
    expect(LinkRequesterSchema.safeParse({ code, confirmedByPhone: true }).success).toBe(false);
    expect(CallbackCancellationSchema.safeParse({ confirmedByPhone: false }).success).toBe(false);
    expect(ApproveActivityLogRequestSchema.safeParse({}).success).toBe(true);
    expect(ApproveActivityLogRequestSchema.safeParse({ reviewNote: "ok" }).success).toBe(false);
    expect(RejectActivityLogRequestSchema.safeParse({ reason: " " }).success).toBe(false);
    expect(RejectActivityLogRequestSchema.safeParse({ reason: "확인", status: "REJECTED" }).success).toBe(false);
  });

  it("normalizes email before authentication", () => {
    const input = LoginRequestSchema.parse({
      email: "  Helper@Example.COM ",
      password: "secret-value",
    });

    expect(input).toEqual({
      email: "helper@example.com",
      password: "secret-value",
    });
  });

  it("rejects roles outside the shared domain", () => {
    expect(UserRoleSchema.safeParse("MANAGER").success).toBe(false);
  });

  it("rejects request states invented outside the source lifecycle", () => {
    expect(RequestStatusSchema.safeParse("ASSIGNED").success).toBe(false);
  });

  it("does not expose sensitive user fields", () => {
    const result = PublicUserSchema.safeParse({
      id: "5e4c2a0e-7cbc-4eab-bd18-e6048c1a7890",
      email: "helper@example.com",
      name: "김도움",
      role: "HELPER",
      passwordHash: "must-not-cross-the-boundary",
    });

    expect(result.success).toBe(false);
  });

  it("validates child recipient with age and phone", () => {
    const parsed = AdminRecipientSchema.parse({
      id: "10000000-0000-4000-8000-000000000001",
      name: "김아동",
      type: "CHILD",
      age: 9,
      region: "청도읍",
      address: "청도읍 ○○로 21",
      phone: "010-2222-0004",
      careNeeds: null,
      assignedHelper: null,
      account: { isLinked: false },
      isArchived: false,
      createdAt: "2026-08-10T01:00:00Z",
      updatedAt: "2026-08-10T01:00:00Z",
    });

    expect(parsed).toMatchObject({ age: 9, phone: "010-2222-0004" });
  });

  it("rejects elderly recipient with age", () => {
    const validElderly = {
      id: "10000000-0000-4000-8000-000000000002",
      name: "최할머니",
      type: "ELDERLY",
      region: "청도읍",
      address: "청도읍 고수리 100",
      phone: "010-2222-0001",
      careNeeds: "말벗",
      assignedHelper: null,
      account: { isLinked: false },
      isArchived: false,
      createdAt: "2026-08-10T01:00:00Z",
      updatedAt: "2026-08-10T01:00:00Z",
    };

    expect(() => AdminRecipientSchema.parse({ ...validElderly, age: 72 })).toThrow();
    expect(AdminRecipientSchema.parse({ ...validElderly, age: null }).age).toBeNull();
  });

  it("parses admin status enums", () => {
    expect(ActivityLogStatusSchema.parse("PENDING_REVIEW")).toBe("PENDING_REVIEW");
    expect(SettlementStatusSchema.parse("PENDING")).toBe("PENDING");
  });
});
