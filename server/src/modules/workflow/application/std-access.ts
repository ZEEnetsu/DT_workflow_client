import type { AuthContext } from '../../identity/application/identity-service.js'

/** The Director may cover any Purchase assignment while explicitly in Purchase mode. */
export const canPurchaseStdLine = (auth: AuthContext, assigneeId?: string) =>
  !!assigneeId && auth.permissions.includes('std:purchase') && (assigneeId === auth.userId || (auth.roles.includes('director') && auth.activeRole === 'purchase'))
