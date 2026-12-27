import type {
  ApiResult,
  ErrorCode,
  ResultMetadata,
} from '../../types/index.js';

export type {
  ApiResult,
  ErrorCode,
  ResultMetadata,
} from '../../types/index.js';

export function success<T>(data: T, metadata: ResultMetadata): ApiResult<T> {
  return { ok: true, data, metadata };
}

export function failure<T = never>(
  code: ErrorCode,
  message: string,
  provider: string,
  requestId: string,
  details: { status?: number; retryAfterMs?: number } = {},
): ApiResult<T> {
  return {
    ok: false,
    error: { code, message, provider, requestId, ...details },
  };
}
