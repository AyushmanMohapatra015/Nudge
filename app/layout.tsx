import type { Metadata } from 'next';
import './globals.css';
import './analytics.css';
import './studio-shell.css';
import StudioShell from '@/components/studio-shell';

export const metadata: Metadata = {
  title: 'Nudge — agreed work, paid work',
  description: 'A scope and payments workspace for independent designers. Review changes, approve invoices, and follow up with confidence.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  const initialMode: 'demo' | 'sandbox' = process.env.NUDGE_MODE === 'sandbox' ? 'sandbox' : 'demo';
  return (
    <html lang="en">
      <body>
        <StudioShell initialMode={initialMode}>{children}</StudioShell>
      </body>
    </html>
  );
}
