import { SERIAL_PREFIX } from '../../domain/orders'
import { cleanCode, cleanLine, dayIssue, dueDayIssue, emailIssue, gstinIssue, hasHidden, lineIssue, LIMITS, moneyIssue, phoneIssue, textIssue, wholeIssue } from '../../domain/input-rules'
import type { ModelInfo, Project, ProjectFields } from './api'

export const MAX_MACHINES = 99
/** The server's messages, so the form says before saving what the server would refuse. */
export const modelCodeIssue = (code: string) => /^(?!0000)\d{4}$/.test(code) ? undefined : 'Model code must be four digits, from 0001 to 9999.'
export const prefixIssue = (prefix: string) => SERIAL_PREFIX.test(cleanCode(prefix)) ? undefined : 'Use 2 to 6 letters or digits for the serial prefix, starting with a letter.'
export const machineCountIssue = (count: unknown) => wholeIssue(count, { label: 'Machine count', min: 1, max: MAX_MACHINES })
/** A line that may stay blank until publishing; once typed it follows the line rules. */
const blankOr = (label: string, value: string, options: { min?: number; max?: number }) => cleanLine(value) || hasHidden(value) ? lineIssue(label, value, options) : undefined
export const emptyProjectFields = (): ProjectFields => ({
  code: '', name: '', expectedDeliveryDate: '', estimatedBudget: '',
  client: { name: '', company: '', email: '', phone: '', gst: '', address: '' },
  modelMode: 'new', serialPrefix: '', machineCount: 1, copyFrom: '',
})

/** An order being edited: its model's code and name, its serial prefix; machines change on the project page. */
export const fieldsOf = (project: Project): ProjectFields => ({
  code: project.modelCode ?? project.code, name: project.name,
  expectedDeliveryDate: project.expectedDeliveryDate ?? '',
  estimatedBudget: project.estimatedBudget ?? '',
  client: { ...emptyProjectFields().client!, ...project.client },
  modelMode: 'new', serialPrefix: project.serialPrefix ?? '', machineCount: project.machineCount ?? 1, copyFrom: '',
})

/**
 * The server's rules, with its messages. `models` (when loaded) lets the form check the model choice and the
 * serial prefix; `existing` is the order being edited, whose saved delivery date is checked as due only once changed.
 */
export function validateProject(fields: ProjectFields, publish: boolean, context: { models?: ModelInfo[]; existing?: Project } = {}): Record<string, string> {
  const issues: Record<string, string> = {}
  const put = (key: string, message: string | undefined) => { if (message && !issues[key]) issues[key] = message }
  const { models, existing } = context
  const own = existing?.modelCode ?? existing?.code
  if (fields.modelMode === 'existing' && !existing) {
    if (!fields.code) issues.code = 'Choose the model this order builds.'
    else if (models && !models.some((model) => model.code === fields.code)) issues.code = 'Choose a model from the list.'
  } else {
    put('code', modelCodeIssue(fields.code))
    if (models?.some((model) => model.code === fields.code && model.code !== own)) put('code', 'This model code is already in use.')
    put('name', lineIssue('Model name', fields.name, { min: 2 }))
    if (fields.serialPrefix) put('serialPrefix', prefixIssue(fields.serialPrefix))
    if (fields.serialPrefix && models?.some((model) => model.serialPrefix === cleanCode(fields.serialPrefix) && model.code !== own)) put('serialPrefix', 'Another model already uses this prefix.')
  }
  if (fields.modelMode === 'copy' && !existing && !fields.copyFrom) issues.copyFrom = 'Choose the model to copy.'
  if (!existing) put('machineCount', machineCountIssue(fields.machineCount))
  const delivery = fields.expectedDeliveryDate ?? ''
  if (delivery) put('expectedDeliveryDate', delivery !== (existing?.expectedDeliveryDate ?? '') ? dueDayIssue(delivery, 'Expected delivery date') : dayIssue(delivery, 'Expected delivery date'))
  if (fields.estimatedBudget) put('estimatedBudget', moneyIssue(fields.estimatedBudget, { label: 'Estimated budget', max: LIMITS.budget }))
  // An internal order asks nothing about a client; a client order needs a name and a way to reach them.
  const client = isInternal(fields) ? undefined : fields.client
  if (client) {
    put('clientName', blankOr('Client name', client.name, { min: 2 }))
    put('company', lineIssue('Company name', client.company))
    put('email', emailIssue(client.email, 'Email'))
    put('phone', phoneIssue(client.phone, 'Phone number'))
    put('gst', gstinIssue(client.gst))
    put('address', textIssue('Address', client.address))
  }
  if (publish) {
    if (!delivery) issues.expectedDeliveryDate = 'Delivery date is required.'
    if (!fields.estimatedBudget) issues.estimatedBudget = 'Budget is required.'
    if (client && !cleanLine(client.name)) issues.clientName = 'Required before publishing.'
    if (client && !cleanLine(client.email) && !cleanLine(client.phone)) issues.contact = 'Add an email or a phone number before publishing.'
  }
  return issues
}

export const isInternal = (fields: Pick<ProjectFields, 'client'>) => fields.client?.kind === 'internal'
export const machineFieldKeys = ['code', 'name', 'serialPrefix', 'machineCount', 'copyFrom', 'expectedDeliveryDate', 'estimatedBudget']
/** `contact` is the email-or-phone rule; it shows under both fields. */
export const clientFieldKeys = ['clientName', 'company', 'email', 'phone', 'contact', 'gst', 'address']
export const formatBudget = (value?: string) => value && Number.isFinite(Number(value))
  ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value)) : 'To be added'
export const formatDelivery = (value?: string) => value && !Number.isNaN(new Date(`${value}T00:00:00`).getTime())
  ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`)) : 'To be added'
