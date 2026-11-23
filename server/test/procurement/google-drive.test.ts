import { describe, expect, it, vi } from 'vitest'
import { GoogleDrive } from '../../src/modules/procurement/infrastructure/google.js'

const credentials = { clientId: 'test', clientSecret: 'test', refreshToken: 'test' }
type Permission = { id: string; type: string; role: string; allowFileDiscovery: boolean }

function setup(initial: Permission[] = []) {
  const permissions = [...initial]
  const list = vi.fn(async () => ({ data: { permissions } }))
  const create = vi.fn(async () => {
    permissions.push({ id: 'public-link', type: 'anyone', role: 'reader', allowFileDiscovery: false })
    return { data: { id: 'public-link' } }
  })
  const update = vi.fn(async () => ({ data: {} }))
  const drive = new GoogleDrive(credentials)
  Object.assign(drive, { api: { permissions: { list, create, update } } })
  return { drive, permissions, list, create, update }
}

describe('Google Drive link access', () => {
  it('creates unlisted reader access once for a reused file', async () => {
    const { drive, create } = setup([{ id: 'vendor', type: 'user', role: 'reader', allowFileDiscovery: false }])
    await drive.shareByLink('drawing-1')
    await drive.shareByLink('drawing-1')
    expect(create).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledWith({
      fileId: 'drawing-1',
      requestBody: { type: 'anyone', role: 'reader', allowFileDiscovery: false },
      supportsAllDrives: true,
    })
  })

  it('makes an existing public permission unlisted and read only', async () => {
    const { drive, create, update } = setup([{ id: 'public-link', type: 'anyone', role: 'writer', allowFileDiscovery: true }])
    await drive.shareByLink('drawing-2')
    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledWith({
      fileId: 'drawing-2', permissionId: 'public-link',
      requestBody: { role: 'reader', allowFileDiscovery: false }, supportsAllDrives: true,
    })
  })

  it.each([400, 409])('rechecks a concurrent permission after a %s response', async (code) => {
    const { drive, permissions, create } = setup()
    create.mockImplementationOnce(async () => {
      permissions.push({ id: 'public-link', type: 'anyone', role: 'reader', allowFileDiscovery: false })
      throw { code }
    })
    await expect(drive.shareByLink('drawing-3')).resolves.toBeUndefined()
  })

  it.each([400, 403])('reports a policy rejection with status %s', async (code) => {
    const { drive, create } = setup()
    const rejection = { code, message: 'public link sharing disabled' }
    create.mockRejectedValueOnce(rejection)
    await expect(drive.shareByLink('drawing-4')).rejects.toBe(rejection)
  })
})
