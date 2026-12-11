import type { AppLogger } from '../logger/logger.js';
import { maskPhone } from '../../shared/phone/phone.js';
import type { SmsMessage, SmsProvider } from './sms-provider.js';

/**
 * Twilio Programmable Messaging (plan.md A7, chosen in Phase 8). The API makes and checks the
 * sign-in codes itself (ADR-006), so a plain SMS is all that's needed; Twilio Verify would
 * generate its own codes instead.
 *
 * Sends from either a Messaging Service (recommended: Twilio picks a sender per country, e.g.
 * a UK number or an alphanumeric sender ID) or a single `From` number or sender ID.
 *
 * Never logs the message body: it contains the code.
 */

export interface TwilioSettings {
  accountSid: string;
  authToken: string;
  /** `MG…`: a Messaging Service. Takes precedence over `from`. */
  messagingServiceSid?: string | undefined;
  /** An E.164 Twilio number or an alphanumeric sender ID (`MusaTheory`). */
  from?: string | undefined;
}

export class TwilioSmsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly twilioCode: number | null,
  ) {
    super(message);
    this.name = 'TwilioSmsError';
  }
}

export class TwilioSmsProvider implements SmsProvider {
  readonly name = 'twilio';

  constructor(
    private readonly settings: TwilioSettings,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async send(message: SmsMessage): Promise<void> {
    const { accountSid, authToken, messagingServiceSid, from } = this.settings;
    const form = new URLSearchParams({ To: message.to, Body: message.body });
    if (messagingServiceSid) form.set('MessagingServiceSid', messagingServiceSid);
    else if (from) form.set('From', from);

    const response = await this.fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );

    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { sid?: string; status?: string };
      this.logger.info(
        { to: maskPhone(message.to), sid: body.sid, status: body.status },
        'SMS accepted by Twilio',
      );
      return;
    }

    // Twilio errors are JSON: { code, message, more_info, status }. The message never contains
    // our text, but can name the number, so only the code and status are logged.
    const error = (await response.json().catch(() => ({}))) as { code?: number };
    const twilioCode = typeof error.code === 'number' ? error.code : null;
    this.logger.error(
      { to: maskPhone(message.to), status: response.status, twilioCode },
      'Twilio refused the SMS',
    );
    throw new TwilioSmsError(
      `Twilio answered ${response.status.toString()}`,
      response.status,
      twilioCode,
    );
  }
}
