import { randomUUID } from 'node:crypto';
import type { AppLogger } from '../logger/logger.js';
import { maskPhone } from '../../shared/phone/phone.js';

/**
 * Text messages (plan.md A7). Sign-in codes are the only SMS the platform sends. Real
 * providers (a UK-capable one such as Twilio Verify or Vonage) arrive in Phase 8; until then
 * development uses the in-memory mailbox and production has no provider.
 *
 * Implementations must never log the message body: it contains the code.
 */

export interface SmsMessage {
  /** E.164 recipient. */
  to: string;
  body: string;
}

export interface SmsProvider {
  readonly name: string;
  /** Resolves once the provider has accepted the message. Throws if it could not be sent. */
  send(message: SmsMessage): Promise<void>;
}

export class SmsUnavailableError extends Error {
  constructor(message = 'No SMS provider is configured') {
    super(message);
    this.name = 'SmsUnavailableError';
  }
}

export interface DevSmsMessage {
  id: string;
  to: string;
  body: string;
  sentAt: string;
}

/**
 * Development and test only: keeps the most recent messages in memory, readable at
 * GET /api/v1/dev/sms. The environment check refuses this provider in production, and the
 * route is only mounted when this provider is in use.
 */
export class DevMailboxSmsProvider implements SmsProvider {
  readonly name = 'dev_mailbox';
  private readonly messages: DevSmsMessage[] = [];

  constructor(
    private readonly logger: AppLogger,
    private readonly capacity = 50,
    private readonly now: () => Date = () => new Date(),
  ) {}

  send(message: SmsMessage): Promise<void> {
    this.messages.unshift({
      id: randomUUID(),
      to: message.to,
      body: message.body,
      sentAt: this.now().toISOString(),
    });
    this.messages.length = Math.min(this.messages.length, this.capacity);
    // A7: log that a message went out, never what it said.
    this.logger.info({ to: maskPhone(message.to) }, 'SMS delivered to the dev mailbox');
    return Promise.resolve();
  }

  /** Newest first. */
  list(): DevSmsMessage[] {
    return [...this.messages];
  }

  /** The newest message to `to`, if any. */
  latestFor(to: string): DevSmsMessage | undefined {
    return this.messages.find((message) => message.to === to);
  }

  clear(): void {
    this.messages.length = 0;
  }
}

/** Production until Phase 8: every send fails, so OTP requests answer 503. */
export class UnconfiguredSmsProvider implements SmsProvider {
  readonly name = 'none';

  send(): Promise<void> {
    return Promise.reject(new SmsUnavailableError());
  }
}
