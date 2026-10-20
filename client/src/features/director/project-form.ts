import { SERIAL_PREFIX } from '../../domain/orders'
import type { ModelInfo, Project, ProjectFields } from './api'

export const MAX_MACHINES = 99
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

/** `models` (when loaded) lets the form check the model choice and the serial prefix before saving. */
export function validateProject(fields: ProjectFields, publish: boolean, context: { models?: ModelInfo[]; existing?: Project } = {}): Record<string, string> {
  const issues: Record<string, string> = {}
  const { models, existing } = context
  const own = existing?.modelCode ?? existing?.code
  if (fields.modelMode === 'existing' && !existing) {
    if (!fields.code) issues.code = 'Choose the model this order builds.'
    else if (models && !models.some((model) => model.code === fields.code)) issues.code = 'Choose a model from the list.'
  } else {
    if (!/^\d{4}$/.test(fields.code)) issues.code = 'Use exactly four digits.'
    else if (models?.some((model) => model.code === fields.code && model.code !== own)) issues.code = 'This model code is already in use.'
    if (!fields.name.trim()) issues.name = 'Model name is required.'
    if (fields.serialPrefix && !SERIAL_PREFIX.test(fields.serialPrefix)) issues.serialPrefix = 'Use 2 to 6 letters or digits, starting with a letter.'
    else if (fields.serialPrefix && models?.some((model) => model.serialPrefix === fields.serialPrefix && model.code !== own)) issues.serialPrefix = 'Another model already uses this prefix.'
  }
  if (fields.modelMode === 'copy' && !existing && !fields.copyFrom) issues.copyFrom = 'Choose the model to copy.'
  if (!existing && (!Number.isInteger(fields.machineCount) || fields.machineCount < 1 || fields.machineCount > MAX_MACHINES)) issues.machineCount = `Build 1 to ${MAX_MACHINES} machines.`
  if (fields.estimatedBudget && (!/^\d+(\.\d{1,2})?$/.test(fields.estimatedBudget) || Number(fields.estimatedBudget) <= 0)) issues.estimatedBudget = 'Enter a positive amount, up to two decimal places.'
  if (fields.client?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.client.email)) issues.email = 'Enter a valid email.'
  if (fields.client?.phone && !/^[+\d][\d\s()+.-]{5,39}$/.test(fields.client.phone)) issues.phone = 'Enter a valid phone number.'
  if (publish) {
    if (!fields.expectedDeliveryDate) issues.expectedDeliveryDate = 'Delivery date is required.'
    if (!fields.estimatedBudget) issues.estimatedBudget = 'Budget is required.'
    for (const key of ['name', 'company', 'email', 'phone'] as const) {
      if (!fields.client?.[key]?.trim()) issues[key === 'name' ? 'clientName' : key] = 'Required before publishing.'
    }
  }
  return issues
}

export const machineFieldKeys = ['code', 'name', 'serialPrefix', 'machineCount', 'copyFrom', 'expectedDeliveryDate', 'estimatedBudget']
export const clientFieldKeys = ['clientName', 'company', 'email', 'phone']
export const formatBudget = (value?: string) => value && Number.isFinite(Number(value))
  ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value)) : 'To be added'
export const formatDelivery = (value?: string) => value && !Number.isNaN(new Date(`${value}T00:00:00`).getTime())
  ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`)) : 'To be added'
