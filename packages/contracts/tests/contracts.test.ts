import { describe, expect, it } from "vitest";

import {
  LoginRequestSchema,
  PublicUserSchema,
  RequestStatusSchema,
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
});
