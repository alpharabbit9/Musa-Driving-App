import type { Metadata } from 'next';
import { AdminApp } from '@/admin/admin-app';
import '../admin.css';

export const metadata: Metadata = {
  title: 'Musa admin',
  description: 'For the school’s admins.',
};

/** Every address under /admin is this page (Caddyfile); src/admin/router.tsx reads the rest. */
export default function Page() {
  return <AdminApp />;
}
