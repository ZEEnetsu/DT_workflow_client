import { existsSync } from 'node:fs'
import { defineConfig } from 'drizzle-kit'

if (existsSync('.env')) process.loadEnvFile('.env')

// Each module owns its tables in modules/<module>/infrastructure/schema.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/modules/*/infrastructure/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  strict: true,
})
