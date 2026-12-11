import type { ReactNode } from 'react';
import { LiveProvider } from '../components/LiveProvider';
import { Shell } from '../components/Shell';
import { themeBootstrap } from '../lib/theme';
import './globals.css';

export const metadata = { title: 'Software Factory' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets data-theme before first paint; the engine's CSP allows exactly this script's hash. */}
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body className="min-h-screen">
        <LiveProvider>
          <Shell>{children}</Shell>
        </LiveProvider>
      </body>
    </html>
  );
}
