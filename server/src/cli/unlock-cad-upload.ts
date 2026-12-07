import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createDatabase } from '../shared/infrastructure/db/client.js'
import { sentToVendor } from '../modules/workflow/application/design.js'
import { activeCadTypes, findCadPart, grantCadUpload, missingCadTypes } from '../modules/workflow/application/late-cad-upload.js'
import { ordersOf } from '../modules/workflow/application/models.js'
import { isPublished } from '../modules/workflow/application/order-status.js'
import { readState, withLockedState, type WorkflowState } from '../modules/workflow/application/state.js'

const args = process.argv.slice(2)
const modelAt = args.indexOf('--model')
const partAt = args.indexOf('--part')
const modelCode = args[modelAt + 1]
const partNo = args[partAt + 1]
const apply = args.includes('--apply')
const expected = ['--model', modelCode, '--part', partNo, ...(apply ? ['--apply'] : [])]
if (!/^\d{4}$/.test(modelCode ?? '') || !partNo || args.length !== expected.length || args.some((arg, index) => arg !== expected[index])) {
  console.error('Usage: unlock-cad-upload --model MODEL_NUMBER --part PART_NUMBER [--apply]')
  process.exit(2)
}

if (existsSync('.env')) process.loadEnvFile('.env')
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running the CAD upload unlock.')
const database = createDatabase(process.env.DATABASE_URL)
const target = new URL(process.env.DATABASE_URL)

function describe(state: WorkflowState) {
  const part = findCadPart(state, modelCode, partNo)
  const lock = sentToVendor(state, part)
  const missing = missingCadTypes(part)
  const active = activeCadTypes(state, part)
  const expiresAt = state.cadUploadGrants?.[part.id]?.expiresAt
  console.log(`Part: ${part.partNo} · ${part.partName} (model ${part.modelCode}; id ${part.id})`)
  console.log(`Vendor lock: ${lock ?? 'none'}`)
  console.log(`Missing CAD: ${missing.join(', ') || 'none'}`)
  console.log(`Active grant: ${active.join(', ') || 'none'}${active.length ? ` (expires ${expiresAt})` : ''}`)
  return { part, lock, missing }
}

try {
  console.log(`Database: ${target.hostname}:${target.port || '5432'}${target.pathname}`)
  if (!apply) {
    const { state } = await readState(database.pool)
    const { lock, missing } = describe(state)
    console.log(lock && missing.length ? 'Preview only. Add --apply to grant the missing files for one hour.' : 'No unlock needed or available for this part.')
  } else {
    const granted = await withLockedState(database.pool, async (state) => {
      const { part, lock, missing } = describe(state)
      if (!ordersOf(state, modelCode).some(isPublished)) throw new Error('Publish this model before granting a Designer upload.')
      if (!lock) throw new Error('This part has no active vendor lock; use the normal Designer upload controls.')
      if (!missing.length) throw new Error('This part already has STEP and DXF files. Replacements remain locked.')
      const at = new Date()
      const next = grantCadUpload(state, part, at)
      const event = {
        id: randomUUID(), partId: part.id, modelCode: part.modelCode,
        actor: 'Production server script', role: 'Admin', at: at.toISOString(), reason: 'Late upload of missing CAD files for record keeping',
        changes: [{ field: 'CAD upload unlock', before: '', after: `${missing.join(', ')} until ${next.cadUploadGrants![part.id].expiresAt}` }],
      }
      return { state: { ...next, audit: [event, ...state.audit] }, result: { types: missing, expiresAt: next.cadUploadGrants![part.id].expiresAt } }
    })
    const { state } = await readState(database.pool)
    console.log(`Granted: ${granted.types.join(', ')} until ${granted.expiresAt}`)
    describe(state)
    console.log('Refresh the Designer page, upload the missing files, and use Save all. Each file closes its own grant when saved.')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await database.pool.end()
}
