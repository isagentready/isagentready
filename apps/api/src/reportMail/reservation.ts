import type { PreparedMail } from "@isagentready/leads/Jobs";

type Message = PreparedMail["message"];
export type MailTrigger = Omit<Message, "issuedAt">;

export const mailboxId = (mail: MailTrigger): string =>
  mail.kind === "verification"
    ? `${mail.kind}:${mail.requestId}:${mail.locale}`
    : `${mail.kind}:${mail.requestId}`;

const windows = { verification: 300_000, access: 60_000, ready: null } as const;

export const reservationExpiry = (message: Message): number | null => {
  const window = windows[message.kind];
  return window === null ? null : message.issuedAt + window;
};

export const reserveEvent = (
  trigger: MailTrigger,
  previous: Message | undefined,
  now: number,
): Message | null => {
  if (previous !== undefined) {
    const expiry = reservationExpiry(previous);
    if (expiry === null || now < expiry) return null;
  }
  return { ...trigger, issuedAt: now };
};
