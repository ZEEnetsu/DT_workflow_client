export interface Project {
  projectId?: string; code: string; name: string; status: 'Draft' | 'Active' | 'Completed'; revision: number; codeLocked: boolean
  expectedDeliveryDate?: string; estimatedBudget?: string; createdAt?: string; publishedAt?: string
  client?: { name: string; company: string; email: string; phone: string; gst: string; address: string }
}
export interface ProjectEvent { id: string; projectId?: string; machineCode: string; actor: string; at: string; reason: string; changes: { field: string; before: unknown; after: unknown }[] }
export type ProjectFields = Pick<Project, 'code' | 'name' | 'expectedDeliveryDate' | 'estimatedBudget' | 'client'>
async function request(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/projects${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Project request failed (${response.status}).`)
  return value
}
export const listProjects = (): Promise<{ projects: Project[]; history: ProjectEvent[] }> => request('')
export const saveProject = (fields: ProjectFields, existing?: Project, confirmed = false, publish = false): Promise<Project> => existing
  ? request(`/${existing.code}`, 'PATCH', { ...fields, revision: existing.revision, confirmCodeChange: confirmed }) : request('', 'POST', { ...fields, publish })
export const projectAction = (project: Project, action: 'publish' | 'complete'): Promise<Project> => request(`/${project.code}/${action}`, 'POST', { revision: project.revision })
