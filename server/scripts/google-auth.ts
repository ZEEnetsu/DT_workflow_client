/**
 * One-time Google sign-in. Opens Google's consent page, receives the answer on a local
 * loopback address, and saves the refresh token to server/.env as GOOGLE_REFRESH_TOKEN.
 * Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from a "Desktop app" OAuth client.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { auth } from '@googleapis/gmail'
import { GOOGLE_SCOPES } from '../src/mail/google.js'

const envPath = '.env'
if (existsSync(envPath)) process.loadEnvFile(envPath)
const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
if (!clientId || !clientSecret) {
  console.error('Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to server/.env first (see server/README.md).')
  process.exit(1)
}

function saveToEnv(key: string, value: string) {
  const current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  const line = `${key}=${value}`
  const pattern = new RegExp(`^${key}=.*$`, 'm')
  writeFileSync(envPath, pattern.test(current) ? current.replace(pattern, line) : `${current.replace(/\n?$/, '\n')}${line}\n`)
}

function openBrowser(url: string) {
  const [command, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref()
}

const server = createServer()
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo
  const client = new auth.OAuth2(clientId, clientSecret, `http://127.0.0.1:${port}`)
  const url = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: GOOGLE_SCOPES })

  server.on('request', async (request, response) => {
    const params = new URL(request.url ?? '/', `http://127.0.0.1:${port}`).searchParams
    const code = params.get('code')
    if (!code) {
      response.writeHead(400, { 'content-type': 'text/plain' }).end(params.get('error') ?? 'No authorisation code received.')
      return
    }
    try {
      const { tokens } = await client.getToken(code)
      if (!tokens.refresh_token) throw new Error('Google returned no refresh token. Remove this app at myaccount.google.com/permissions and run the script again.')
      saveToEnv('GOOGLE_REFRESH_TOKEN', tokens.refresh_token)
      response.writeHead(200, { 'content-type': 'text/html' }).end('<p style="font-family:sans-serif">Signed in. You can close this tab and return to the terminal.</p>')
      console.log('\nSaved GOOGLE_REFRESH_TOKEN to server/.env. Set MAIL_MODE=google and restart the server.')
    } catch (error) {
      response.writeHead(500, { 'content-type': 'text/plain' }).end('Sign-in failed. See the terminal.')
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    } finally {
      server.close()
    }
  })

  console.log('Sign in with the Google account that should send the emails and own the drawings:\n')
  console.log(url)
  console.log('\nWaiting for Google…')
  openBrowser(url)
})
