import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import CollectionsStudio from '@/components/collections-studio';
import { validSession } from '@/lib/auth';
import { mode } from '@/lib/store';

export const dynamic = 'force-dynamic';

export default async function Page() {
  if (mode() !== 'demo' && !validSession((await cookies()).get('nudge_session')?.value ?? '')) redirect('/');
  return <CollectionsStudio />;
}
