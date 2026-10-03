import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The first Fastify app in each test file loads the API-docs plugins, which takes a few seconds on a cold start.
    testTimeout: 30_000,
  },
})
