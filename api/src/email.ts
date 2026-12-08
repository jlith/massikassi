import { EmailClient } from "@azure/communication-email";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export type SendEmail = (message: EmailMessage, log: (msg: string) => void) => Promise<void>;

/**
 * Sends through Azure Communication Services when ACS_CONNECTION_STRING and
 * EMAIL_SENDER are set. Otherwise the email is only written to the log,
 * which is the normal setup for local development.
 */
export const sendEmail: SendEmail = async (message, log) => {
  const connectionString = process.env.ACS_CONNECTION_STRING;
  const sender = process.env.EMAIL_SENDER;
  if (!connectionString || !sender) {
    log(`[email not configured, not sent] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
    return;
  }
  const client = new EmailClient(connectionString);
  await client.beginSend({
    senderAddress: sender,
    content: { subject: message.subject, plainText: message.text },
    recipients: { to: [{ address: message.to }] },
  });
};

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
