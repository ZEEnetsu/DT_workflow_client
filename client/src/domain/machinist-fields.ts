import { OPERATION_TYPES } from './operations'
import type { Machinist } from './types'

/** A machinist's skills are the operations PPC plans on the shop floor. */
export const MACHINIST_SKILLS = OPERATION_TYPES
export type MachinistSkill = (typeof MACHINIST_SKILLS)[number]

/** Skills de-duplicated, in the listed order (as the server stores them). */
export const orderedSkills = (skills: readonly string[]): MachinistSkill[] => MACHINIST_SKILLS.filter((skill) => skills.includes(skill))
export const skillsLabel = (skills: readonly string[]) => skills.join(', ')

/** The server's check: at least one skill. */
export const skillsIssue = (skills: readonly string[]) => skills.length ? undefined : 'Choose at least one skill.'

/** What saving these skills changes, for the review: the skills added and taken away. */
export function skillChanges(before: readonly string[], after: readonly string[]) {
  const was = orderedSkills(before), now = orderedSkills(after)
  return { added: now.filter((skill) => !was.includes(skill)), removed: was.filter((skill) => !now.includes(skill)), changed: skillsLabel(was) !== skillsLabel(now) }
}

/** Where a machinist stands: offered, or why not. */
export const machinistStatus = (machinist: Machinist) => machinist.removedAt ? machinist.inactive ?? 'Deleted' : 'Active'
/** An older entry the Director hasn't moved into the employee directory yet. */
export const notInDirectory = (machinist: Machinist) => !machinist.employeeRef
