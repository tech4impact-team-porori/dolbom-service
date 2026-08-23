import { ErrorResponseSchema } from "@darori/contracts";

const FALLBACK_MESSAGE = "로그인 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.";

export function loginErrorMessage(value: unknown) {
  const parsed = ErrorResponseSchema.safeParse(value);
  if (!parsed.success) return FALLBACK_MESSAGE;

  if (parsed.data.error.code === "INVALID_CREDENTIALS") {
    return "이메일 또는 비밀번호가 올바르지 않습니다.";
  }
  if (parsed.data.error.code === "USER_DISABLED") {
    return "사용이 중지된 계정입니다. 관리자에게 문의해 주세요.";
  }
  return parsed.data.error.message || FALLBACK_MESSAGE;
}
