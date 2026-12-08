export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Local development: emails are written to the log, not sent.
 * When the app is deployed, this is where Azure Communication Services Email
 * gets plugged in (ACS_CONNECTION_STRING and EMAIL_SENDER settings).
 */
export async function sendEmail(message: EmailMessage, log: (msg: string) => void): Promise<void> {
  log(`[email not sent: email is not set up yet] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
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
