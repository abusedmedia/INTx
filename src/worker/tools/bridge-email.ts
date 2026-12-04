const MAX_SUBJECT = 998;
const MAX_BODY = 100_000;

/** Sends one message through the EMAIL binding. The From address is EMAIL_FROM. */
export async function sendBridgeEmail(env: Env, args: Record<string, unknown>): Promise<string> {
  if (typeof env.EMAIL?.send !== "function") {
    return JSON.stringify({ error: "Email sending is not configured on this deployment." });
  }
  const from = emailAddress(env.EMAIL_FROM);
  if (!from) {
    return JSON.stringify({
      error: "Set EMAIL_FROM to an address on a domain onboarded to Email Sending.",
    });
  }
  const to = emailAddress(args.to);
  if (!to) return JSON.stringify({ error: "Send one recipient address." });
  const subject = boundedText(args.subject, MAX_SUBJECT);
  if (!subject) return JSON.stringify({ error: "Write a subject." });
  const text = boundedText(args.text, MAX_BODY);
  if (!text) return JSON.stringify({ error: "Write the message." });
  const html = optionalBody(args.html);
  if (html === false) return JSON.stringify({ error: "The message is too long." });

  try {
    const result = await env.EMAIL.send({
      to,
      from,
      subject,
      text,
      ...(html ? { html } : {}),
    });
    return JSON.stringify({ messageId: result.messageId });
  } catch (error) {
    return JSON.stringify({ error: emailFailure(error) });
  }
}

function emailAddress(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length < 3 || trimmed.length > 320 || /\s/.test(trimmed)) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return "";
  return trimmed;
}

function boundedText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return "";
  return trimmed;
}

function optionalBody(value: unknown): string | false | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_BODY) return false;
  return trimmed;
}

function emailFailure(error: unknown): string {
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  if (code === "E_RECIPIENT_PLAN_RESTRICTED") {
    return "On the Workers Free plan this address must be a verified destination. Add it under Email Routing destination addresses and confirm it, or use Workers Paid to send to any recipient.";
  }
  if (
    code === "E_SENDER_DOMAIN_NOT_AVAILABLE" ||
    code === "E_SENDER_DOMAIN_NOT_CONFIGURED" ||
    code === "E_EMAIL_SENDING_NOT_READY"
  ) {
    return "Onboard the sender domain to Email Sending, then set EMAIL_FROM to an address on that domain.";
  }
  if (code === "E_SENDER_NOT_VERIFIED") return "EMAIL_FROM is not allowed by the email binding.";
  if (code === "E_DAILY_LIMIT_EXCEEDED") {
    return "The daily sending limit is reached. A verified destination address can still receive mail.";
  }
  if (code === "E_RATE_LIMIT_EXCEEDED") return "Email sending is rate limited. Try again later.";
  if (code === "E_RECIPIENT_SUPPRESSED") return "That recipient is on the suppression list.";
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return "The email could not be sent.";
}
