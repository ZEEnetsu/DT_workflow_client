/** The legacy machinist plan's list entries (operation-queue.ts); the plan is no longer edited. */
export type QueuePin = 'top' | 'bottom'
export interface QueueEntry {
  /** `partId/stepId` */
  key: string
  partId: string
  /** The operation's place in its part's route: 0 is Op 1. */
  index: number
  pin?: QueuePin
}

export const queueKey = (partId: string, stepId: string) => `${partId}/${stepId}`
