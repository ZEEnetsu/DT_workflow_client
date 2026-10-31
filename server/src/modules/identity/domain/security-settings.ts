import { DomainError } from '../../../shared/domain/errors.js'

/**
 * Device lock mode. Off: no device checks. Watch: devices and sign-ins are recorded and would-be blocks are logged,
 * nobody is refused. Enforce: every account signs in only on its approved devices.
 */
export const SECURITY_MODES = ['off', 'watch', 'enforce'] as const
export type SecurityMode = (typeof SECURITY_MODES)[number]

export interface PasswordRules {
  minLength: number
  requireLetterAndNumber: boolean
  /** 0 = passwords never expire. */
  expiryDays: number
  /** How many earlier passwords may not be reused; 0 = no check. */
  historyCount: number
}

export interface LockoutRules {
  maxFailedAttempts: number
  windowMinutes: number
  lockMinutes: number
}

export interface SecuritySettings {
  mode: SecurityMode
  password: PasswordRules
  lockout: LockoutRules
}

export const PASSWORD_MAX_LENGTH = 128

/** Today's behaviour before the Developer changes anything: 8+ characters, 5 tries in 15 minutes lock for 15. */
export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  mode: 'watch',
  password: { minLength: 8, requireLetterAndNumber: false, expiryDays: 0, historyCount: 0 },
  lockout: { maxFailedAttempts: 5, windowMinutes: 15, lockMinutes: 15 },
}

export const SETTING_LIMITS = {
  minLength: { min: 8, max: 64 },
  expiryDays: { min: 0, max: 365 },
  historyCount: { min: 0, max: 24 },
  maxFailedAttempts: { min: 3, max: 20 },
  windowMinutes: { min: 1, max: 1440 },
  lockMinutes: { min: 1, max: 1440 },
} as const

function whole(value: unknown, key: keyof typeof SETTING_LIMITS, label: string) {
  const { min, max } = SETTING_LIMITS[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new DomainError('invalid', `${label} must be a whole number from ${min} to ${max}.`)
  return value
}

/** Validates settings from the panel; stored rows go through it too, so a hand-edited row can't loosen anything silently. */
export function normalizeSecuritySettings(input: unknown): SecuritySettings {
  const value = (input ?? {}) as Partial<{ mode: unknown; password: Partial<Record<keyof PasswordRules, unknown>>; lockout: Partial<Record<keyof LockoutRules, unknown>> }>
  if (!SECURITY_MODES.includes(value.mode as SecurityMode)) throw new DomainError('invalid', 'Mode must be off, watch or enforce.')
  const password = value.password ?? {}
  const lockout = value.lockout ?? {}
  if (typeof password.requireLetterAndNumber !== 'boolean') throw new DomainError('invalid', 'Choose whether passwords need letters and numbers.')
  return {
    mode: value.mode as SecurityMode,
    password: {
      minLength: whole(password.minLength, 'minLength', 'Minimum password length'),
      requireLetterAndNumber: password.requireLetterAndNumber,
      expiryDays: whole(password.expiryDays, 'expiryDays', 'Password expiry (days)'),
      historyCount: whole(password.historyCount, 'historyCount', 'Earlier passwords to block'),
    },
    lockout: {
      maxFailedAttempts: whole(lockout.maxFailedAttempts, 'maxFailedAttempts', 'Wrong passwords before lock'),
      windowMinutes: whole(lockout.windowMinutes, 'windowMinutes', 'Counting window (minutes)'),
      lockMinutes: whole(lockout.lockMinutes, 'lockMinutes', 'Lock time (minutes)'),
    },
  }
}

/** The first rule a password breaks, in plain words; null when it passes. */
export function passwordProblem(password: string, rules: PasswordRules): string | null {
  if (password.length < rules.minLength || password.length > PASSWORD_MAX_LENGTH) return `Password must be ${rules.minLength}–${PASSWORD_MAX_LENGTH} characters.`
  if (rules.requireLetterAndNumber && !(/\p{L}/u.test(password) && /\p{N}/u.test(password))) return 'Password must contain letters and numbers.'
  return null
}

export function assertPassword(password: string, rules: PasswordRules) {
  const problem = passwordProblem(password, rules)
  if (problem) throw new DomainError('invalid', problem)
}

export function passwordExpired(changedAt: Date, rules: PasswordRules, now: Date) {
  return rules.expiryDays > 0 && now.getTime() - changedAt.getTime() >= rules.expiryDays * 86_400_000
}
