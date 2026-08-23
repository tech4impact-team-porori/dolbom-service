import { describe, expect, it } from "vitest";

import { loginErrorMessage } from "../src/api/errors.js";
import { roleDestination } from "../src/auth/routing.js";

describe("client auth decisions", () => {
  it.each([
    ["HELPER", "/(helper)"],
    ["REQUESTER", "/(requester)"],
    ["ADMIN", "/admin-not-supported"],
  ] as const)("routes %s to %s", (role, destination) => {
    expect(roleDestination(role)).toBe(destination);
  });

  it("shows a useful message for invalid credentials", () => {
    expect(
      loginErrorMessage({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Email or password is incorrect.",
        },
      }),
    ).toBe("이메일 또는 비밀번호가 올바르지 않습니다.");
  });

  it("uses the safe fallback for malformed server errors", () => {
    expect(loginErrorMessage({ unexpected: true })).toBe(
      "로그인 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.",
    );
  });
});
