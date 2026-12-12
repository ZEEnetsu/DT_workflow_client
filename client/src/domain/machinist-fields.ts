import { OPERATION_TYPES } from './operations'
import { cleanEmail, cleanLine, emailIssue, lineIssue, LIMITS, phoneIssue } from './input-rules'
import type { Machinist } from './types'

/** A machinist's skills are the operations PPC plans on the shop floor. */
export const MACHINIST_SKILLS = OPERATION_TYPES
export type MachinistSkill = (typeof MACHINIST_SKILLS)[number]

/** What PPC types in the add / edit form. The machinist ID is never typed: the server assigns it. */
export interface MachinistFields { name: string; skills: MachinistSkill[]; phone: string; email: string; accountLoginId: string }
export type MachinistIssues = Partial<Record<keyof MachinistFields, string>>

export const emptyMachinist = (): MachinistFields => ({ name: '', skills: [], phone: '', email: '', accountLoginId: '' })
export const fieldsOf = (machinist: Machinist): MachinistFields => ({ name: machinist.name, skills: orderedSkills(machinist.skills ?? []), phone: machinist.phone ?? '', email: machinist.email ?? '', accountLoginId: machinist.accountLoginId ?? '' })
/** Skills de-duplicated, in the listed order (as the server stores them). */
export const orderedSkills = (skills: readonly string[]): MachinistSkill[] => MACHINIST_SKILLS.filter((skill) => skills.includes(skill))
/** The form as the server will store it. */
export const cleanMachinist = (fields: MachinistFields): MachinistFields => ({ name: cleanLine(fields.name), skills: orderedSkills(fields.skills), phone: cleanLine(fields.phone), email: cleanEmail(fields.email), accountLoginId: cleanLine(fields.accountLoginId) })

/** The server's checks and messages: name and at least one skill required; phone and email checked once filled in. */
export function machinistIssues(fields: MachinistFields): MachinistIssues {
  const issues: MachinistIssues = {}
  const name = lineIssue('Name', fields.name, { min: 1, max: LIMITS.name })
  if (name) issues.name = name
  if (!fields.skills.length) issues.skills = 'Choose at least one skill.'
  const phone = phoneIssue(fields.phone)
  if (phone) issues.phone = phone
  const email = emailIssue(fields.email)
  if (email) issues.email = email
  if (fields.accountLoginId && (fields.accountLoginId.length > 80 || !/^[A-Za-z0-9._@-]+$/.test(fields.accountLoginId))) issues.accountLoginId = 'Enter a valid account login ID.'
  return issues
}

const LABELS: Record<keyof MachinistFields, string> = { name: 'Name', skills: 'Skills', phone: 'Phone', email: 'Email', accountLoginId: 'Account login ID' }
export const skillsLabel = (skills: readonly string[]) => skills.join(', ')

/** The edits an edit form would save, field by field, for the review before saving. */
export function machinistChanges(before: MachinistFields, after: MachinistFields): { field: keyof MachinistFields; label: string; before: string; after: string }[] {
  const a = cleanMachinist(before), b = cleanMachinist(after)
  return (Object.keys(LABELS) as (keyof MachinistFields)[]).flatMap((field) => {
    const was = field === 'skills' ? skillsLabel(a.skills) : a[field], now = field === 'skills' ? skillsLabel(b.skills) : b[field]
    return was === now ? [] : [{ field, label: LABELS[field], before: was, after: now }]
  })
}
