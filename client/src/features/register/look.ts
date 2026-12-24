import type { Signal } from '../../shared/ui/Status'

/** The status colour of a document or one of its parts, in the seven-signal system. */
const SIGNAL: Record<string, Signal> = {
  Ordered: 'active', 'Partially received': 'active', Delayed: 'problem', Received: 'done', Closed: 'idle', Cancelled: 'problem',
  'Awaiting quote': 'todo', Quoted: 'active', Chosen: 'done', 'Not chosen': 'idle', Withdrawn: 'problem',
  // The Director's Vendor orders panel.
  'RFQ sent': 'rework', 'Winner chosen': 'todo',
}
export const stageSignal = (stage: string): Signal => SIGNAL[stage] ?? 'idle'

export const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`
