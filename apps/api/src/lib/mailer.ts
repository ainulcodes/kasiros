// Mailer abstraction. ConsoleMailer is the dev implementation — it just logs
// the email content to stderr (you'll see the verification + reset URLs in
// `docker compose logs api`). Drop-in replacements for production:
//
//   class ResendMailer implements Mailer {
//     constructor(private key: string) {}
//     async send(msg: EmailMessage) {
//       await fetch('https://api.resend.com/emails', { ... });
//     }
//   }
//
// Same shape for Postmark, AWS SES, etc. The auth routes only ever talk to
// the Mailer interface, so swapping doesn't touch domain code.

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  // html optional — we render text-only for now; templates land with a real
  // mailer.
  html?: string;
};

export interface Mailer {
  send(msg: EmailMessage): Promise<void>;
}

export class ConsoleMailer implements Mailer {
  async send(msg: EmailMessage): Promise<void> {
    // stderr so it's visible in `docker compose logs api` and CI.
    process.stderr.write(
      [
        '',
        '─── ConsoleMailer ──────────────────────────────────────────────',
        `to:      ${msg.to}`,
        `subject: ${msg.subject}`,
        '',
        msg.text,
        '──────────────────────────────────────────────────────────────',
        ''
      ].join('\n')
    );
  }
}

// Singleton mailer the auth routes use. Swap by mutating this export
// (or by injecting via the request context in a follow-up).
let activeMailer: Mailer = new ConsoleMailer();

export function getMailer(): Mailer {
  return activeMailer;
}

export function setMailer(m: Mailer): void {
  activeMailer = m;
}
