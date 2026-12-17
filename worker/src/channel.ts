import { HttpError } from "./http";

export type IdentityType = "email" | "phone";

export type OutboundMail = { to: string; subject: string; text: string };

export interface Mailer {
  send(mail: OutboundMail): Promise<void>;
}

export const FROM_ADDRESS = "noreply@9527.pro";
export const FROM_NAME = "我的卡路里";
export const FROM_HEADER = `${FROM_NAME} <${FROM_ADDRESS}>`;
export const RESEND_EMAILS_URL = "https://api.resend.com/emails";

/** 可选。默认不走 Cloudflare Email Service。 */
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

type ResendErrorBody = { name?: string; message?: string };

/** 把 Resend 的状态码和 name 收成给前端看的中文。 */
export function resendFailure(status: number, body: ResendErrorBody, retryAfter: string | null): { status: number; error: string } {
  const name = body.name || "";
  if (name === "daily_quota_exceeded") return { status: 429, error: "今天的验证码邮件已发完，请明天再试" };
  if (name === "monthly_quota_exceeded") return { status: 429, error: "本月的验证码邮件已发完" };
  if (status === 429 || name === "rate_limit_exceeded") {
    const wait = Number(retryAfter);
    const extra = Number.isFinite(wait) && wait > 0 ? `请 ${Math.ceil(wait)} 秒后再试` : "请稍后再试";
    return { status: 429, error: `发送太频繁，${extra}` };
  }
  return { status: 502, error: "验证码邮件发送失败，请稍后再试" };
}

/** 默认发信：POST https://api.resend.com/emails ，Bearer RESEND_API_KEY。 */
export function resendMailer(apiKey: string | undefined, fetchImpl: typeof fetch = fetch): Mailer {
  return {
    async send(mail) {
      if (!apiKey) throw new HttpError(500, "服务器未配置完成");
      let response: Response;
      try {
        response = await fetchImpl(RESEND_EMAILS_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ from: FROM_HEADER, to: [mail.to], subject: mail.subject, text: mail.text }),
        });
      } catch (error) {
        console.error(JSON.stringify({ message: "resend fetch failed", error: error instanceof Error ? error.message : String(error) }));
        throw new HttpError(502, "验证码邮件发送失败，请稍后再试");
      }
      if (response.ok) return;
      let body: ResendErrorBody = {};
      try { body = await response.json() as ResendErrorBody; } catch { body = {}; }
      const failure = resendFailure(response.status, body, response.headers.get("retry-after"));
      console.error(JSON.stringify({ message: "resend rejected", status: response.status, name: body.name || "" }));
      throw new HttpError(failure.status, failure.error);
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
