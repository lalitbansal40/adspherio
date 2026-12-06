export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** Short labels for the provider's dashboard, e.g. { template: 'test' }. */
  tags?: Record<string, string>;
}

export interface EmailProvider {
  readonly name: 'smtp' | 'resend' | (string & {});
  send(message: EmailMessage): Promise<{ providerMessageId: string }>;
  close?(): Promise<void> | void;
}
