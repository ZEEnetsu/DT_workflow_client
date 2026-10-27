import { describe, expect, it } from 'vitest'
import type { NotificationItem } from '../../lib/notifications-api'
import { diffArrivals, LIST_LIMIT } from './arrivals'

const item = (id: string, extra: Partial<NotificationItem> = {}): NotificationItem => ({ id, role: 'ppc', kind: 'update', type: 'drawings-ready', severity: 'info', title: `Title ${id}`, body: '', link: '/ppc', machineCode: null, createdAt: '2026-10-12T04:30:00.000Z', read: false, ...extra })
const ids = (items: NotificationItem[]) => items.map((each) => each.id)

describe('notification arrivals', () => {
  it('takes the first list as the baseline, so signing in or reloading is silent', () => {
    expect(diffArrivals(null, [item('a'), item('b', { severity: 'danger' })])).toMatchObject({ fresh: [], urgent: false })
  })

  it('counts new unread notices once, and never read ones', () => {
    const { snapshot } = diffArrivals(null, [item('a')])
    const next = diffArrivals(snapshot, [item('c'), item('b', { read: true }), item('a')])
    expect(ids(next.fresh)).toEqual(['c'])
    expect(next.urgent).toBe(false)
    expect(ids(diffArrivals(next.snapshot, [item('c'), item('b', { read: true }), item('a')]).fresh)).toEqual([])
  })

  it('sounds again for a notice raised again, but not for text the reminder job rewrote', () => {
    const { snapshot } = diffArrivals(null, [item('a'), item('r', { kind: 'reminder', severity: 'warning', body: '2 parts' })])
    expect(ids(diffArrivals(snapshot, [item('a', { createdAt: '2026-10-12T05:00:00.000Z' }), item('r', { kind: 'reminder', severity: 'warning', body: '3 parts' })]).fresh)).toEqual(['a'])
  })

  it('uses the urgent tone for danger, including a reminder that turns overdue', () => {
    const { snapshot } = diffArrivals(null, [item('r', { kind: 'reminder', severity: 'warning' })])
    const escalated = diffArrivals(snapshot, [item('r', { kind: 'reminder', severity: 'danger' })])
    expect(escalated).toMatchObject({ urgent: true })
    expect(ids(escalated.fresh)).toEqual(['r'])
    expect(diffArrivals(escalated.snapshot, [item('r', { kind: 'reminder', severity: 'danger' })]).fresh).toEqual([])
    expect(diffArrivals(snapshot, [item('r', { kind: 'reminder', severity: 'warning' }), item('f', { severity: 'danger' })]).urgent).toBe(true)
  })

  it('ignores old notices moving back inside the 100 the server sends', () => {
    const time = (minute: number) => new Date(Date.UTC(2026, 9, 12, 4, minute)).toISOString()
    const full = Array.from({ length: LIST_LIMIT }, (_, index) => item(`n${index}`, { createdAt: time(100 - index) }))
    const { snapshot } = diffArrivals(null, full)
    const next = diffArrivals(snapshot, [item('new', { createdAt: time(200) }), ...full.slice(0, -2), item('back', { createdAt: time(0) })])
    expect(ids(next.fresh)).toEqual(['new'])
  })
})
