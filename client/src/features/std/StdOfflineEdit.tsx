import { dayIssue, moneyIssue } from '../../domain/input-rules'

/** Off-system records: the drafts Get quotation and Purchase orders keep in their cells, and the checks they share. */
/** Days are kept as typed (blank is none) and sent as whole numbers: dispatch days after the PO, transit days to us. */
export interface OfflineRfqSlot { vendorCode?: string; name: string; requestedDate: string; price: string; dispatchDays: string; transitDays: string }
export interface OfflineRfqDraft { slots: OfflineRfqSlot[]; winnerSlot?: number; winnerCode?: string }
export interface OfflinePoDraft { vendorCode?: string; vendorName: string; placedDate: string; dispatchDays: string; transitDays: string; price: string; reference: string }

export const todayIndia = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
export const priceIssue = (value: string) => value ? moneyIssue(value, { label: 'Unit price' }) : undefined
export const actualDateIssue = (value: string, label: string) => dayIssue(value, label) || (value > todayIndia() ? `${label} cannot be in the future.` : undefined)
