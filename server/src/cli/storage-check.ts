import { existsSync } from 'node:fs'
import { loadConfig } from '../config.js'
import { createFileStorage } from '../shared/storage/index.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
await createFileStorage(config.storage).check()
console.log(`Private storage connection check passed: ${config.storage.provider}. No files uploaded or emails sent.`)
