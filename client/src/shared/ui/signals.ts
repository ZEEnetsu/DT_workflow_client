import type { Signal, Tone } from './Status'
import { TONE_SIGNAL } from './Status'

/** The signal of each status word, as approved in docs/design-system. Words that are not here follow their tone. */
const SIGNALS: Record<string, Signal> = {
  'Drawing pending': 'todo', 'Needs route': 'todo', 'Needs vendor': 'todo', 'Choose vendors': 'todo', 'Choose winner': 'todo',
  'Awaiting quote decision': 'active', 'Awaiting prices': 'active', 'RFQ sent': 'active',
  'Winner selected': 'todo', 'Winner locked': 'todo', 'Ready to order': 'todo', 'Ready for PO': 'todo', 'Direct order': 'todo',
  Ordered: 'active', 'PO sent': 'active', 'Partially received': 'active', Delayed: 'problem', Received: 'done',
  'Material needed': 'todo', 'Material ordered': 'active', 'Material received': 'done', 'Mechanist assigned': 'active',
  'With Quality · to inspect': 'active', 'Return to confirm': 'todo', 'Rework · At vendor': 'rework', 'Rework back · to inspect': 'active', 'All OK': 'done',
  'On hold': 'hold', Paused: 'hold',
  'Awaiting approval': 'todo', 'Awaiting routing': 'todo', Assigned: 'active', 'Delivery date needed': 'todo', 'Lead time needed': 'todo', 'Unit price needed': 'todo', 'In transit': 'active', 'Dispatch overdue': 'problem', 'Awaiting Minor receipt': 'active', 'In stock': 'done',
  'Winner chosen': 'todo', 'Vendor chosen': 'todo', Won: 'todo', 'Awaiting PPC': 'active',
}

export const statusSignal = (label: string, tone: Tone): Signal => SIGNALS[label] ?? (label.startsWith('Re-order') ? 'rework' : TONE_SIGNAL[tone])
