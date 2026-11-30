import type { AuthContext } from '../../identity/application/identity-service.js'

/** The Director may cover any Purchase assignment while explicitly in Purchase mode. */
export const canPurchaseStdLine = (auth: AuthContext, assigneeId?: string, route: 'major' | 'minor' = 'major') =>
  route === 'major' && !!assigneeId && auth.permissions.includes('std:purchase') && (assigneeId === auth.userId || (auth.roles.includes('director') && auth.activeRole === 'purchase'))

export const canReceiveMinorStdLine = (auth: AuthContext, assigneeId?: string, route: 'major' | 'minor' = 'major') =>
  route === 'minor' && !!assigneeId && auth.permissions.includes('std:minor:receive') && (assigneeId === auth.userId || (auth.roles.includes('director') && auth.activeRole === 'purchase_minor'))
