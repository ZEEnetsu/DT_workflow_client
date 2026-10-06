import type { EmailLog } from './types'

/** Combined and legacy single-part records share the same history/counting rules. */
export const emailPartIds = (email: Pick<EmailLog, 'partId' | 'partIds'>): string[] => email.partIds ?? (email.partId ? [email.partId] : [])
