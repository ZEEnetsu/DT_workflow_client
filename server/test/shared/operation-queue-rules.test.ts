import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { allowedRange, moveIssue, moveTo, pinIssue, pinTo, type QueueEntry, type QueuePin } from '../../src/shared/domain/operation-queue-rules.js'

// A: three operations; B and C: one each. Layout: #1 C (top), #2 A op1, #3 B, #4 A op2, #5 A op3, #6 D (bottom).
const entry = (partId: string, index: number, pin?: QueuePin): QueueEntry => ({ key: `${partId}/op-${index + 1}`, partId, index, ...(pin ? { pin } : {}) })
const list = () => [entry('C', 0, 'top'), entry('A', 0), entry('B', 0), entry('A', 1), entry('A', 2), entry('D', 0, 'bottom')]
const keys = (entries: QueueEntry[] | undefined) => entries?.map((item) => `${item.key}${item.pin ? `:${item.pin}` : ''}`)

describe('machinist plan rules', () => {
  it('is the same file the client checks with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/operation-queue-rules.ts')).toBe(read('../../src/shared/domain/operation-queue-rules.ts'))
  })

  it('keeps rows between the pins and their own part\'s operations', () => {
    expect(allowedRange(list(), 'B/op-1')).toEqual({ min: 2, max: 5 })
    expect(allowedRange(list(), 'A/op-1')).toEqual({ min: 2, max: 3 })
    expect(allowedRange(list(), 'A/op-2')).toEqual({ min: 3, max: 4 })
    expect(allowedRange(list(), 'A/op-3')).toEqual({ min: 5, max: 5 })
    expect(allowedRange(list(), 'C/op-1')).toBeUndefined()
  })

  it('moves a row or says why not, numbered as PPC sees the list', () => {
    expect(keys(moveTo(list(), 'B/op-1', 2).entries)).toEqual(['C/op-1:top', 'B/op-1', 'A/op-1', 'A/op-2', 'A/op-3', 'D/op-1:bottom'])
    expect(keys(moveTo(list(), 'B/op-1', 5).entries)).toEqual(['C/op-1:top', 'A/op-1', 'A/op-2', 'A/op-3', 'B/op-1', 'D/op-1:bottom'])
    expect(moveIssue(list(), 'B/op-1', 1)).toBe('#1 is pinned to the top. Choose #2–5.')
    expect(moveIssue(list(), 'B/op-1', 6)).toBe('#6 is pinned to the bottom. Choose #2–5.')
    expect(moveIssue(list(), 'A/op-2', 2)).toBe('Op 2 must stay after Op 1 (#2). Choose #3–4.')
    expect(moveIssue(list(), 'A/op-2', 5)).toBe('Op 2 must stay before Op 3 (#5). Choose #3–4.')
    expect(moveIssue(list(), 'B/op-1', 3)).toBe('It is already at #3.')
    expect(moveIssue(list(), 'B/op-1', 9)).toBe('There is no #9. Choose #2–5.')
    expect(moveIssue(list(), 'B/op-1', 2.5)).toBe('Enter a whole number. Choose #2–5.')
    expect(moveIssue(list(), 'C/op-1', 3)).toBe('Unpin Op 1 before moving it.')
    expect(moveIssue([entry('A', 0), entry('A', 1)], 'A/op-1', 2)).toBe('Op 1 must stay before Op 2 (#2). It can only be at #1.')
  })

  it('pins to the end of the top block or the start of the bottom one, in route order', () => {
    expect(keys(pinTo(list(), 'B/op-1', 'top').entries)).toEqual(['C/op-1:top', 'B/op-1:top', 'A/op-1', 'A/op-2', 'A/op-3', 'D/op-1:bottom'])
    expect(keys(pinTo(list(), 'B/op-1', 'bottom').entries)).toEqual(['C/op-1:top', 'A/op-1', 'A/op-2', 'A/op-3', 'B/op-1:bottom', 'D/op-1:bottom'])
    expect(pinIssue(list(), 'A/op-2', 'top')).toBe('Pin Op 1 to the top first.')
    expect(pinIssue(list(), 'A/op-1', 'bottom')).toBe('Pin Op 3 to the bottom first.')
    expect(pinIssue(list(), 'C/op-1', 'top')).toBe('It is already pinned to the top.')
    expect(pinIssue(list(), 'B/op-1', null)).toBe('It is not pinned.')
    const topped = pinTo(pinTo(list(), 'A/op-1', 'top').entries!, 'A/op-2', 'top').entries!
    expect(keys(topped)).toEqual(['C/op-1:top', 'A/op-1:top', 'A/op-2:top', 'B/op-1', 'A/op-3', 'D/op-1:bottom'])
    expect(pinIssue(topped, 'A/op-1', null)).toBe('Unpin Op 2 first.')
    // Unpinning lands just below the top pins.
    expect(keys(pinTo(topped, 'C/op-1', null).entries)).toEqual(['A/op-1:top', 'A/op-2:top', 'C/op-1', 'B/op-1', 'A/op-3', 'D/op-1:bottom'])
    expect(keys(pinTo(list(), 'D/op-1', null).entries)).toEqual(['C/op-1:top', 'A/op-1', 'B/op-1', 'A/op-2', 'A/op-3', 'D/op-1'])
  })
})
