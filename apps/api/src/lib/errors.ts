import type { AdminErrorReason, ApiErrorCode } from "@darori/contracts";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly reason?: AdminErrorReason,
  ) {
    super(message);
    this.name = "AppError";
  }
}

