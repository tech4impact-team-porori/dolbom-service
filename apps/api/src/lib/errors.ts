import type { ApiErrorCode, ApiErrorReason } from "@darori/contracts";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly reason?: ApiErrorReason,
  ) {
    super(message);
    this.name = "AppError";
  }
}
