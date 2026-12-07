import { webEnv } from '@/config/env';

/** Support contact (no support tickets in Phase 1). */
export function Footer({ className = '' }: { className?: string }) {
  return (
    <footer
      className={`flex flex-col items-center justify-between gap-2 py-6 text-xs text-muted-foreground sm:flex-row ${className}`}
    >
      <span>© {new Date().getFullYear()} Adspherio</span>
      <span>
        Need help?{' '}
        <a className="text-brand-blue hover:underline" href={`mailto:${webEnv.VITE_SUPPORT_EMAIL}`}>
          {webEnv.VITE_SUPPORT_EMAIL}
        </a>
        {' · '}
        <a
          className="text-brand-blue hover:underline"
          href={`tel:${webEnv.VITE_SUPPORT_PHONE.replace(/\s/g, '')}`}
        >
          {webEnv.VITE_SUPPORT_PHONE}
        </a>
      </span>
    </footer>
  );
}
