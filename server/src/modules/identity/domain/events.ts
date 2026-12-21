/** Things that happened to an account or a device; each one is written to the auth_events audit log. */
export const IDENTITY_EVENT_TYPES = [
  'UserCreated',
  /** Login ID or display name changed by a Developer. */
  'UserProfileChanged',
  /** Written just before the account row is removed; its user_id then becomes null, login_id and detail stay. */
  'UserDeleted',
  /** An older login joined its employee record (its ID became the EMP Id). */
  'EmployeeLinked',
  'UserRolesChanged',
  'PasswordChanged',
  'PasswordChangeRequired',
  'UserStatusChanged',
  'EmailChanged',
  'AccountRulesChanged',
  'LoginSucceeded',
  'LoginFailed',
  /** Right password, refused by the device lock or an account rule (Enforce). */
  'LoginBlocked',
  /** What Enforce would have refused, recorded in Watch mode. */
  'WouldBlock',
  'AccountLocked',
  'LoggedOut',
  'RoleSwitched',
  /** A session ended by the device lock, an account rule or a Developer. */
  'SessionEnded',
  'DeviceRequested',
  'DeviceSeen',
  'DeviceChanged',
  'DeviceApproved',
  'DeviceRenamed',
  'DeviceRevoked',
  'DeviceAccountsChanged',
  'SecuritySettingsChanged',
] as const
export type IdentityEventType = (typeof IDENTITY_EVENT_TYPES)[number]

export interface IdentityEvent {
  type: IdentityEventType
  /** The account the event is about; absent for an unknown login ID or a device-only event. */
  userId?: string
  /** Empty for device-only events. */
  loginId: string
  at: Date
  detail?: Record<string, unknown>
  deviceId?: string | null
}

/** Who did it and from where; written next to every event. */
export interface EventContext {
  ip?: string | null
  userAgent?: string | null
  /** The signed-in person who made the change (a Developer); absent for the account's own actions and the CLI. */
  actorId?: string | null
  deviceId?: string | null
}
