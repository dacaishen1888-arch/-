export type IdentityType = "email" | "phone";

export type OutboundMail = { to: string; subject: string; text: string };

export interface Mailer {
  send(mail: OutboundMail): Promise<void>;
}

export const FROM_ADDRESS = "noreply@9527.pro";
export const FROM_NAME = "我的卡路里";

export function cloudflareMailer(email: SendEmail): Mailer {
  return {
    async send(mail) {
      await email.send({
        to: mail.to,
        from: { email: FROM_ADDRESS, name: FROM_NAME },
        subject: mail.subject,
        text: mail.text,
      });
    },
  };
}

export function emailOtp(code: string): { subject: string; text: string } {
  return {
    subject: `我的卡路里验证码 ${code}`,
    text: `验证码 ${code}，10 分钟内有效。如果不是你在登录，忽略这封邮件即可。`,
  };
}

/** 验证码发送渠道。邮件已实现；短信只留这个接口，不发送。 */
export interface OtpChannel {
  readonly type: IdentityType;
  normalize(raw: string): string | null;
  sendCode(target: string, code: string): Promise<void>;
}

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export function normalizeEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value.length < 3 || value.length > 254 || !EMAIL_RE.test(value)) return null;
  return value;
}

export function emailChannel(mailer: Mailer): OtpChannel {
  return {
    type: "email",
    normalize: normalizeEmail,
    async sendCode(target, code) {
      const body = emailOtp(code);
      await mailer.send({ to: target, subject: body.subject, text: body.text });
    },
  };
}

export class SmsNotImplementedError extends Error {
  readonly code = "sms_not_implemented";
  constructor() {
    super("短信通道尚未开通");
  }
}

/** 大陆手机号规范成 E.164，供以后绑定。sendCode 不会发出短信。 */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) return `+86${digits}`;
  if (digits.length === 13 && digits.startsWith("861")) return `+${digits}`;
  return null;
}

export function phoneChannel(): OtpChannel {
  return {
    type: "phone",
    normalize: normalizePhone,
    async sendCode() {
      throw new SmsNotImplementedError();
    },
  };
}
