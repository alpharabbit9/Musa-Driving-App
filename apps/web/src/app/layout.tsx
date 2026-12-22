import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import './globals.css';
import './room.css';
import './entrance.css';

// Sora, bundled like the app's (SIL OFL 1.1, fonts/OFL.txt): nothing loads from another site.
const sora = localFont({
  src: [
    { path: '../fonts/Sora-400.woff2', weight: '400' },
    { path: '../fonts/Sora-500.woff2', weight: '500' },
    { path: '../fonts/Sora-600.woff2', weight: '600' },
  ],
  variable: '--font-sora',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Join your class · Musa Driving Theory Training Center',
  description: 'Join your Musa driving theory class from a browser.',
  // Class links are private: no search results, and no class codes in other sites' logs.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f5f8' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB" className={sora.variable}>
      <body>{children}</body>
    </html>
  );
}
