import { EmailClient, type EmailMessage as AcsEmailMessage } from "@azure/communication-email";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** The part of the Azure Communication Services client that sending uses, so tests can pass a fake. */
export interface EmailSender {
  beginSend(message: AcsEmailMessage): Promise<unknown>;
}

let client: EmailSender | undefined;

/** Replaces the email client (tests). `undefined` goes back to the one built from the settings. */
export function setEmailSender(next: EmailSender | undefined) {
  client = next;
}

/**
 * Sends an email with Azure Communication Services Email when ACS_CONNECTION_STRING and
 * EMAIL_SENDER are set. Without them (local development) the email is written to the log.
 *
 * Sending is accepted by the service and then delivered in the background, so this
 * doesn't wait for delivery: the request would otherwise take several seconds.
 */
export async function sendEmail(message: EmailMessage, log: (msg: string) => void): Promise<void> {
  const connectionString = process.env.ACS_CONNECTION_STRING;
  const senderAddress = process.env.EMAIL_SENDER;
  if (!senderAddress || (!client && !connectionString)) {
    log(`[email not sent: email is not set up] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
    return;
  }
  client ??= new EmailClient(connectionString!);
  await client.beginSend({
    senderAddress,
    recipients: { to: [{ address: message.to }] },
    content: { subject: message.subject, plainText: message.text },
  });
}

export function inviteEmail(to: string, eventName: string, link: string): EmailMessage {
  return {
    to,
    subject: `Your Massikassi event: ${eventName}`,
    text:
      `Hello!\n\nYou created the event "${eventName}" on Massikassi.\n\n` +
      `Open it, and share it with your group, with this link:\n${link}\n\n` +
      `Anyone with the link can see and edit the event, so share it only with your group.\n\nCheers,\nMassikassi`,
  };
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
