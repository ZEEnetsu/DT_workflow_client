import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The mail server (server/) listens on 127.0.0.1:4000; the app reaches it through this proxy.
// DT_API_TARGET points a second dev client at another API (e.g. a throwaway verification server).
const mailServer = process.env.DT_API_TARGET ?? 'http://127.0.0.1:4000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/api': mailServer, '/preview-files': mailServer } },
  test: { environment: 'node' },
})
