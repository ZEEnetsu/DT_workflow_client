/**
 * Errors the domain and application layers raise on purpose. The HTTP layer maps each code to a
 * status; anything else is an unexpected failure.
 */
export type DomainErrorCode =
  | 'invalid' // 400: the request breaks a rule
  | 'unauthenticated' // 401: not signed in, or wrong credentials
  | 'forbidden' // 403: signed in without the needed permission
  | 'not_found' // 404
  | 'conflict' // 409: clashes with current state (duplicate ID, last Developer)
  | 'locked' // 423: account temporarily locked
  | 'device_proof_required' // 401: the session's device must prove itself again (silent, done by the client)
  | 'device_not_approved' // 403: this browser is not an approved device
  | 'sign_in_blocked' // 403: right password, but the account may not sign in here or now
  | 'password_change_required' // 403: the session may only change its password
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
  device_proof_required: 401, device_not_approved: 403, sign_in_blocked: 403, password_change_required: 403,
}
