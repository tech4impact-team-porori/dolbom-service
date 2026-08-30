import { describe, expect, it } from "vitest";

import {
  ActivityLogStatusSchema,
  AdminRecipientSchema,
  LoginRequestSchema,
  PublicUserSchema,
  RequestStatusSchema,
  SettlementStatusSchema,
  UserRoleSchema,
} from "../src/index.js";

describe("public API contracts", () => {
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

