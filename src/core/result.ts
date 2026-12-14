export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'HTTP_ERROR'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_UPSTREAM_PAYLOAD'
  | 'PARTIAL_RESULT'
  | 'INTERNAL_ERROR';

export interface ResultMetadata {
  provider: string;
  requestId: string;
  warnings?: string[];
  pagination?: {
    offset: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
}

export type ApiResult<T> =
  | { ok: true; data: T; metadata: ResultMetadata }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string;
        requestId: string;
        provider: string;
        status?: number;
        retryAfterMs?: number;
      };
    };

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
