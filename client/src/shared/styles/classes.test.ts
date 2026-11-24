import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tw } from './classes'

/** The utility a token applies, after its variants (`max-[640px]:[&_b]:z-10` → `z-10`). */
function utilityOf(token: string) {
  let depth = 0, start = 0
  for (let index = 0; index < token.length; index++) {
    const char = token[index]
    if (char === '[') depth++
    else if (char === ']') depth--
    else if (char === ':' && depth === 0) start = index + 1
  }
  return token.slice(start).replace(/^!?-?/, '')
}

// A spacing, size, position or stacking utility glued to the next class (`z-40flex`) is silently dropped by
// Tailwind together with its neighbour; it once broke the top bar's whole layout.
const GLUED = /^(z|p[xytblrse]?|m[xytblrse]?|gap(-[xy])?|w|h|size|min-[wh]|top|left|right|bottom|inset(-[xy])?|translate-[xy])-\d+(\.\d+)?[a-z]/

describe('class recipes', () => {
  it('has no utility glued to the next one', () => {
    const source = readFileSync(new URL('./classes.ts', import.meta.url), 'utf8')
    const glued = source.split(/[\s'"`,]+/).filter((token) => GLUED.test(utilityOf(token)))
    expect(glued).toEqual([])
  })

  it('lays the top bar out as one flex row above page bars', () => {
    expect(tw('topbar').split(' ')).toEqual(expect.arrayContaining(['flex', 'z-40', 'items-center']))
  })

  it.each([
    ['mfg-pin-no', 'left-0', 'max-[640px]:!w-[112px]'],
    ['mfg-pin-preview', '!left-[136px]', 'max-[640px]:!left-[112px]'],
    ['mfg-pin-name', '!left-[224px]', 'max-[640px]:!left-[176px]'],
    ['mfg-pin-name-compact', '!left-[136px]', 'max-[640px]:!left-[112px]'],
  ])('pins %s body cells at the correct desktop and mobile offsets', (recipe, desktop, mobile) => {
    const classes = tw(`${recipe} sticky-body`).split(' ')
    expect(classes).toEqual(expect.arrayContaining(['sticky', 'z-[3]', 'bg-surface', desktop, mobile]))
    expect(classes).not.toContain('sticky-col')
    expect(tw(`${recipe} sticky-head`).split(' ')).toEqual(expect.arrayContaining(['sticky', '!z-[4]', '!bg-surface-soft']))
  })
})
