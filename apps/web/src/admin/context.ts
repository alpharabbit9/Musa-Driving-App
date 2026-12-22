import { createContext, useContext } from 'react';
import type { Api, Me } from '@/lib/api';
import type { Store } from './store';

/** A question before a change: what will happen, and optionally why. */
export interface Ask {
  title: string;
  message: string;
  confirm: string;
  danger?: boolean;
  /** Also asks for a reason. */
  reason?: { required: boolean; hint?: string };
  /** Makes the change and returns what to say when it is done. A failure keeps the question open. */
  act: (reason: string) => Promise<string>;
}

export interface Admin {
  api: Api;
  me: Me;
  store: Store;
  ask: (question: Ask) => void;
  say: (text: string) => void;
}

export const AdminContext = createContext<Admin | null>(null);

export function useAdmin(): Admin {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error('Only for the admin pages.');
  return admin;
}
