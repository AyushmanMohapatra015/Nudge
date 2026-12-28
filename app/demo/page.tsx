import type { Metadata } from 'next';
import SplitDemo from '@/components/split-demo';

export const metadata: Metadata = {
  title: 'Nudge — Live Owner ↔ Client Demo',
  description: 'Side-by-side owner workspace and private client portal live walkthrough.',
};

export default function DemoPage() {
  return <SplitDemo />;
}
