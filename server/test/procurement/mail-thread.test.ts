import { describe, expect, it, vi } from 'vitest'
import { composeMime } from '../../src/modules/procurement/infrastructure/compose.js'
import { GmailMailer } from '../../src/modules/procurement/infrastructure/google.js'

const mail = { to: 'a@b.test', subject: 'Re: Purchase order PO-26-00007', html: '<p>T</p>', text: 'T' }
const thread = { root: '<dispatch-1@densotech.in>', reply: true, gmailThreadId: '18f0a1b2c3d4e5f6' }

function gmail(send: ReturnType<typeof vi.fn>) {
  const mailer = new GmailMailer({ clientId: 'test', clientSecret: 'test', refreshToken: 'test' }, 'Denso Tech')
  Object.assign(mailer, { api: { users: { messages: { send } } } })
  return mailer
}

describe('vendor mail threads', () => {
  it('names the conversation in the headers: every email its root, a reply also what it answers', async () => {
    const first = (await composeMime({ ...mail, thread: { root: thread.root } })).toString()
    expect(first).toContain('References: <dispatch-1@densotech.in>')
    expect(first).not.toContain('In-Reply-To')
    const reply = (await composeMime({ ...mail, thread })).toString()
    expect(reply).toContain('References: <dispatch-1@densotech.in>')
    expect(reply).toContain('In-Reply-To: <dispatch-1@densotech.in>')
    expect((await composeMime(mail)).toString()).not.toContain('References')
  })

  it('replies inside the Gmail thread, and sends once more without it when Gmail no longer has the thread', async () => {
    const send = vi.fn(async (_: { requestBody: { threadId?: string }; media: { mimeType: string } }) => ({ data: { id: 'm1', threadId: 't1' } }))
    expect(await gmail(send).send({ ...mail, thread })).toEqual({ messageId: 'm1', threadId: 't1' })
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][0].requestBody.threadId).toBe(thread.gmailThreadId)
    // The message goes as an upload, so attachments are not held to the raw field's 5 MB.
    expect(send.mock.calls[0][0].media.mimeType).toBe('message/rfc822')

    const gone = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 404 })).mockResolvedValueOnce({ data: { id: 'm2' } })
    expect(await gmail(gone).send({ ...mail, thread })).toEqual({ messageId: 'm2' })
    expect(gone).toHaveBeenCalledTimes(2)
    expect(gone.mock.calls[1][0].requestBody.threadId).toBeUndefined()
  })

  it('never sends again when the result is unknown', async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error('Timeout'), { code: 503 }))
    await expect(gmail(send).send({ ...mail, thread })).rejects.toThrow('Timeout')
    expect(send).toHaveBeenCalledOnce()
  })
})
