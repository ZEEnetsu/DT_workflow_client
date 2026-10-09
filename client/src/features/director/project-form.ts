import type { Project, ProjectFields } from './api'

export const emptyProjectFields = (): ProjectFields => ({
  code: '', name: '', expectedDeliveryDate: '', estimatedBudget: '',
  client: { name: '', company: '', email: '', phone: '', gst: '', address: '' },
})

export const fieldsOf = (project: Project): ProjectFields => ({
  code: project.code, name: project.name,
  expectedDeliveryDate: project.expectedDeliveryDate ?? '',
  estimatedBudget: project.estimatedBudget ?? '',
  client: { ...emptyProjectFields().client!, ...project.client },
})

export function validateProject(fields: ProjectFields, publish: boolean): Record<string, string> {
  const issues: Record<string, string> = {}
  if (!/^\d{4}$/.test(fields.code)) issues.code = 'Use exactly four digits.'
  if (!fields.name.trim()) issues.name = 'Machine name is required.'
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

export const machineFieldKeys = ['code', 'name', 'expectedDeliveryDate', 'estimatedBudget']
export const clientFieldKeys = ['clientName', 'company', 'email', 'phone']
export const formatBudget = (value?: string) => value && Number.isFinite(Number(value))
  ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value)) : 'To be added'
export const formatDelivery = (value?: string) => value && !Number.isNaN(new Date(`${value}T00:00:00`).getTime())
  ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`)) : 'To be added'
