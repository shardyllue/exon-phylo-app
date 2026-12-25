import type { ErrorCode } from '../../../types/index.js';

interface NcbiFailure extends Error {
  code: ErrorCode;
  status?: number;
  retryAfterMs?: number;
}

export function isNcbiFailure(error: unknown): error is NcbiFailure {
  const codes: ErrorCode[] = [
    'INVALID_INPUT',
    'NOT_FOUND',
    'HTTP_ERROR',
    'RATE_LIMITED',
    'TIMEOUT',
    'NETWORK_ERROR',
    'INVALID_UPSTREAM_PAYLOAD',
    'PARTIAL_RESULT',
    'INTERNAL_ERROR',
  ];
  return (
    error instanceof Error &&
    'code' in error &&
    codes.includes((error as NcbiFailure).code)
  );
}

