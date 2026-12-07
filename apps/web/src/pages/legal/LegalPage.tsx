import { PRIVACY_VERSION, TERMS_VERSION } from '@adspherio/shared';

import { Alert } from '@/components/ui/feedback';
import { AuthHeading } from '@/layouts/AuthLayout';

const PAGES = {
  terms: { title: 'Terms of Service', version: TERMS_VERSION },
  privacy: { title: 'Privacy Policy', version: PRIVACY_VERSION },
} as const;

/**
 * Placeholder for the legal texts. SEC-03 adds the full drafts (to be checked by a lawyer); the
 * version shown here is the one signup records.
 */
export function LegalPage({ page }: { page: keyof typeof PAGES }) {
  const { title, version } = PAGES[page];
  return (
    <div className="space-y-4">
      <AuthHeading title={title} description={`Version ${version}`} />
      <Alert tone="info">
        The full text is being prepared and reviewed. Until then, questions about how we use your
        data can be sent to our support email below.
      </Alert>
    </div>
  );
}
