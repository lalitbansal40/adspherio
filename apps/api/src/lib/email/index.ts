import { env } from '@/config/env';
import { EMAIL_LOGO_KEY, type Brand, COMPANY_ADDRESS_PLACEHOLDER } from '@/emails/brand';
import { publicUrl } from '@/lib/storage';

import { createResendProvider } from './resend';
import { createSmtpProvider } from './smtp';
import type { EmailProvider } from './types';

export type { EmailMessage, EmailProvider } from './types';

/** Builds the provider chosen by EMAIL_PROVIDER (env.ts already checked its settings). */
export function createEmailProvider(): EmailProvider {
  if (env.EMAIL_PROVIDER === 'resend') {
    return createResendProvider({ apiKey: env.RESEND_API_KEY as string, from: env.EMAIL_FROM });
  }
  return createSmtpProvider({
    host: env.SMTP_HOST as string,
    port: env.SMTP_PORT as number,
    from: env.EMAIL_FROM,
  });
}

let provider: EmailProvider | undefined;

/** The shared provider (created on first use). */
export function getEmailProvider(): EmailProvider {
  provider ??= createEmailProvider();
  return provider;
}

export async function closeEmailProvider(): Promise<void> {
  await provider?.close?.();
  provider = undefined;
}

/** Brand values for emails. TODO(ADM-05): support email/phone and address from platform settings. */
export function brandFromEnv(): Brand {
  return {
    logoUrl: publicUrl(EMAIL_LOGO_KEY),
    appUrl: env.WEB_APP_URL,
    supportEmail: env.SUPPORT_EMAIL,
    supportPhone: env.SUPPORT_PHONE,
    companyAddress: COMPANY_ADDRESS_PLACEHOLDER,
  };
}
