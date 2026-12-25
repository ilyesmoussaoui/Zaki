import { ERRORS, type ErrorCode, type PermissionKey, type Problem } from '@zaki/contracts';

export interface AppErrorDetails {
  readonly params?: Record<string, string | number | null>;
  readonly fields?: { path: string; code: string }[];
  readonly approvable?: PermissionKey;
}

/** An expected failure. Anything else that is thrown becomes `server.unexpected`. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    readonly details: AppErrorDetails = {},
  ) {
    super(code);
    this.name = 'AppError';
    this.status = ERRORS[code];
  }

  toProblem(requestId?: string): Problem {
    return {
      type: `urn:zaki:problem:${this.code}`,
      status: this.status,
      code: this.code,
      ...this.details,
      ...(requestId ? { requestId } : {}),
    };
  }
}
