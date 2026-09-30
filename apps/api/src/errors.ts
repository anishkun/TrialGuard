/** Error codes of api/openapi.yaml `Error.error.code`. */
export type ErrorCode =
  | 'invalid_request'
  | 'invalid_email'
  | 'invalid_ip'
  | 'unauthorized'
  | 'key_scope_insufficient'
  | 'not_found'
  | 'idempotency_conflict'
  | 'rate_limited'
  | 'overloaded'
  | 'internal_error';

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly param?: string,
  ) {
    super(message);
  }
}

export const notFound = () => new ApiError(404, 'not_found', 'No such signup in this account');
