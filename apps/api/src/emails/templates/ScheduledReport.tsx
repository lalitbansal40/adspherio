import { Link } from '@react-email/components';
import { z } from 'zod';

import { SAMPLE_BRAND, type Brand } from '../brand';
import { Button, Heading, KeyValueTable, Layout, Paragraph } from '../components';
import { emailTheme } from '../components/theme';

/**
 * RPX-04: a scheduled report. The totals are in the email; the file is attached, or linked when
 * it is too big. Every email has an unsubscribe link for this address and schedule.
 */
export const propsSchema = z.strictObject({
  scheduleName: z.string().min(1).max(60),
  accountName: z.string().min(1).max(150),
  range: z.string().min(1).max(60),
  totals: z
    .array(z.strictObject({ label: z.string().max(60), value: z.string().max(60) }))
    .min(1)
    .max(8),
  /** Set when the file is too big to attach. */
  downloadUrl: z.url().optional(),
  linkDays: z.number().int().positive(),
  format: z.enum(['CSV', 'Excel', 'PDF']),
  reportsUrl: z.url(),
  unsubscribeUrl: z.url(),
});
export type ScheduledReportProps = z.infer<typeof propsSchema>;

export const subject = (props: ScheduledReportProps): string =>
  `${props.scheduleName}: Adspherio report for ${props.range}`;

export function ScheduledReport({
  brand,
  scheduleName,
  accountName,
  range,
  totals,
  downloadUrl,
  linkDays,
  format,
  reportsUrl,
  unsubscribeUrl,
}: ScheduledReportProps & { brand: Brand }) {
  return (
    <Layout brand={brand} preview={`${accountName} · ${range}`}>
      <Heading>{scheduleName}</Heading>
      <Paragraph>
        Your Adspherio report for {accountName}, {range} (IST).
      </Paragraph>
      <KeyValueTable rows={totals} />
      {downloadUrl ? (
        <>
          <Paragraph>
            The {format} file is too big to attach. Download it within {linkDays} days.
          </Paragraph>
          <Button href={downloadUrl}>Download the report</Button>
        </>
      ) : (
        <Paragraph>The full report is attached as a {format} file.</Paragraph>
      )}
      <Paragraph muted>
        See more in your <Link href={reportsUrl}>Adspherio reports</Link>.
      </Paragraph>
      <Paragraph muted>
        You get this email because this address was added to a scheduled report.{' '}
        <Link href={unsubscribeUrl} style={{ color: emailTheme.muted }}>
          Unsubscribe from this report
        </Link>
        .
      </Paragraph>
    </Layout>
  );
}

ScheduledReport.PreviewProps = {
  brand: SAMPLE_BRAND,
  scheduleName: 'Daily campaign summary',
  accountName: 'Sharma Electronics',
  range: '11 Dec 2026',
  totals: [
    { label: 'Impressions', value: '1,24,500' },
    { label: 'Clicks', value: '1,830' },
    { label: 'Spend', value: '₹4,512.00' },
    { label: 'Conversions', value: '42' },
  ],
  linkDays: 7,
  format: 'PDF',
  reportsUrl: 'http://localhost:5173/reports',
  unsubscribeUrl: 'http://localhost:5173/report-email?action=unsubscribe&token=sample',
} satisfies ScheduledReportProps & { brand: Brand };

export default ScheduledReport;
