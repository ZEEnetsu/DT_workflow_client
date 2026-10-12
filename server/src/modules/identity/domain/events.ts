/** Things that happened to an account; each one is written to the auth_events audit log. */
export interface IdentityEvent {
  type:
    | 'UserCreated'
    | 'UserRolesChanged'
    | 'PasswordChanged'
    | 'UserStatusChanged'
    | 'EmailChanged'
    | 'LoginSucceeded'
    | 'LoginFailed'
    | 'AccountLocked'
    | 'LoggedOut'
  /** Absent for a sign-in attempt with an unknown login ID. */
  userId?: string
  loginId: string
  at: Date
  detail?: Record<string, unknown>
}
