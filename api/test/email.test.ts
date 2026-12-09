import { afterEach, describe, expect, it } from "vitest";
import { inviteEmail, sendEmail, setEmailSender } from "../src/email";

afterEach(() => {
  setEmailSender(undefined);
  delete process.env.ACS_CONNECTION_STRING;
  delete process.env.EMAIL_SENDER;
});

describe("sendEmail", () => {
  it("writes the email to the log when email isn't set up", async () => {
    const logged: string[] = [];
    await sendEmail(inviteEmail("a@example.com", "Trip", "https://x/e/1"), (m) => logged.push(m));
    expect(logged[0]).toContain("email not sent");
    expect(logged[0]).toContain("https://x/e/1");
  });

  it("sends through Azure Communication Services from the configured sender", async () => {
    process.env.EMAIL_SENDER = "DoNotReply@example.azurecomm.net";
    const sent: unknown[] = [];
    setEmailSender({ beginSend: async (m) => void sent.push(m) });
    const logged: string[] = [];
    await sendEmail(inviteEmail("a@example.com", "Trip", "https://x/e/1"), (m) => logged.push(m));
    expect(logged).toEqual([]);
    expect(sent).toEqual([
      {
        senderAddress: "DoNotReply@example.azurecomm.net",
        recipients: { to: [{ address: "a@example.com" }] },
        content: { subject: "Your Massikassi event: Trip", plainText: expect.stringContaining("https://x/e/1") },
      },
    ]);
  });

  it("passes on a failure so the caller can log it", async () => {
    process.env.EMAIL_SENDER = "DoNotReply@example.azurecomm.net";
    setEmailSender({ beginSend: async () => Promise.reject(new Error("429 Too Many Requests")) });
    await expect(sendEmail(inviteEmail("a@example.com", "T", "l"), () => {})).rejects.toThrow("429");
  });
});
