/**
 * Errors the domain and application layers raise on purpose. The HTTP layer maps each code to a
 * status; anything else is an unexpected failure.
 */
export type DomainErrorCode =
  | 'invalid' // 400: the request breaks a rule
  | 'unauthenticated' // 401: not signed in, or wrong credentials
  | 'forbidden' // 403: signed in without the needed permission
  | 'not_found' // 404
  | 'conflict' // 409: clashes with current state (duplicate ID, last Admin)
  | 'locked' // 423: account temporarily locked
  | 'unavailable' // 503: a required service (e.g. the database) is not configured
  | 'upstream' // 502: an outside service (Gmail, Drive) failed

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode, message: string) {
    super(message)
    this.name = 'DomainError'
  }
}

export const STATUS_BY_CODE: Record<DomainErrorCode, number> = {
  invalid: 400, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, locked: 423, unavailable: 503, upstream: 502,
}
