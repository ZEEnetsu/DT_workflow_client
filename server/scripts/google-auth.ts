/**
 * pnpm google:auth [--save]
 * One-time Google sign-in for the account that sends vendor email and owns the shared drawings.
 * Opens Google's consent page and receives the answer on http://127.0.0.1:53682, which must be an
 * authorised redirect URI of the OAuth client in GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.
 * Prints the refresh token (paste it into the server's GOOGLE_REFRESH_TOKEN); --save writes it to server/.env.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { auth } from '@googleapis/gmail'
import { GOOGLE_SCOPES } from '../src/modules/procurement/infrastructure/google.js'

const PORT = 53682
const redirectUri = `http://127.0.0.1:${PORT}`
const envPath = '.env'
const save = process.argv.includes('--save')
if (existsSync(envPath)) process.loadEnvFile(envPath)
const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
if (!clientId || !clientSecret) {
  console.error('Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to server/.env first.')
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

const client = new auth.OAuth2(clientId, clientSecret, redirectUri)
const url = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent select_account', scope: GOOGLE_SCOPES })
const server = createServer(async (request, response) => {
  const params = new URL(request.url ?? '/', redirectUri).searchParams
  const code = params.get('code')
  if (!code) {
    response.writeHead(400, { 'content-type': 'text/plain' }).end(params.get('error') ?? 'No authorisation code received.')
    return
  }
  try {
    const { tokens } = await client.getToken(code)
    if (!tokens.refresh_token) throw new Error('Google returned no refresh token. Remove this app at myaccount.google.com/permissions and run the script again.')
    response.writeHead(200, { 'content-type': 'text/html' }).end('<p style="font-family:sans-serif">Signed in. You can close this tab and return to the terminal.</p>')
    if (save) {
      saveToEnv('GOOGLE_REFRESH_TOKEN', tokens.refresh_token)
      console.log('\nSaved GOOGLE_REFRESH_TOKEN to server/.env. Restart the server, then run pnpm mail:check.')
    } else {
      console.log('\nRefresh token (keep it private; it can send email as this account):\n')
      console.log(tokens.refresh_token)
      console.log('\nPut it in GOOGLE_REFRESH_TOKEN on the server, then run the mail check. server/.env was not changed.')
    }
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain' }).end('Sign-in failed. See the terminal.')
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  } finally {
    server.close()
  }
})

server.on('error', (error) => { console.error(`Could not listen on ${redirectUri}: ${error.message}`); process.exit(1) })
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Sign in with the Google account that should SEND vendor emails and own the drawings.`)
  console.log(`The OAuth client must list ${redirectUri} as an authorised redirect URI.\n`)
  console.log(url)
  console.log('\nWaiting for Google…')
  openBrowser(url)
})
