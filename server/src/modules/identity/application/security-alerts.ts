import type { Clock } from '../../../shared/application/clock.js'
import type { InlineImage, Mailer } from '../../procurement/application/ports.js'
import { ALERT_TYPES, securityAlertEmail, type AlertType, type SecurityAlert } from '../domain/security-alert-email.js'

/** Where security alerts go. `raise` never throws: an alert must not break a sign-in. */
export interface SecurityAlertSink {
  raise(alert: SecurityAlert): void
  /** Sends alerts held back by the 15-minute window; the server calls it every minute. */
  flush(): Promise<void>
}

export const noAlerts: SecurityAlertSink = { raise() {}, async flush() {} }

export interface MailAlertOptions {
  mailer: Mailer
  /** Active Developers' emails, read when an alert goes out. */
  recipients: () => Promise<string[]>
  clock: Clock
  publicUrl: string
  /** The development test switch: every email goes here instead. */
  redirectTo?: string
  images?: () => InlineImage[]
  windowMinutes?: number
}

/**
 * Emails Developers. The first alert of a type goes out at once; more of the same type within the window wait and
 * go out together, so a burst of blocked sign-ins is one email with a count.
 */
export class MailSecurityAlerts implements SecurityAlertSink {
  private queues = new Map<AlertType, SecurityAlert[]>(ALERT_TYPES.map((type) => [type, []]))
  private lastSent = new Map<AlertType, number>()

  constructor(private options: MailAlertOptions) {}

  raise(alert: SecurityAlert) {
    this.queues.get(alert.type)!.push(alert)
    if (this.windowOpen(alert.type)) void this.send(alert.type)
  }

  async flush() {
    await Promise.all(ALERT_TYPES.filter((type) => this.queues.get(type)!.length && this.windowOpen(type)).map((type) => this.send(type)))
  }

  private windowOpen(type: AlertType) {
    const last = this.lastSent.get(type)
    return last === undefined || this.options.clock.now().getTime() - last >= (this.options.windowMinutes ?? 15) * 60_000
  }

  private async send(type: AlertType) {
    const alerts = this.queues.get(type)!.splice(0)
    if (!alerts.length) return
    this.lastSent.set(type, this.options.clock.now().getTime())
    try {
      const recipients = await this.options.recipients()
      if (!recipients.length) return
      const content = securityAlertEmail(alerts, this.options.publicUrl)
      const images = this.options.images?.() ?? []
      const targets = this.options.redirectTo ? [this.options.redirectTo] : recipients
      for (const to of targets) {
        await this.options.mailer.send({
          to, subject: this.options.redirectTo ? `[TEST for ${recipients.join(', ')}] ${content.subject}` : content.subject,
          html: content.html, text: content.text, images,
        })
      }
    } catch (error) {
      console.error(`Security alert email failed: ${error instanceof Error ? error.message : error}`)
    }
  }
}
