import type { ReactNode } from 'react';
import { LiveProvider } from '../components/LiveProvider';
import { Shell } from '../components/Shell';
import { TooltipProvider } from '../components/ui/tooltip';
import { themeBootstrap } from '../lib/theme';
import './globals.css';

export const metadata = {
  title: 'Masna',
  icons: {
    icon: [
      { url: '/brand/icon.svg', type: 'image/svg+xml' },
      { url: '/brand/icon-32.png', type: 'image/png', sizes: '32x32' },
    ],
    apple: '/brand/apple-icon.png',
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets data-theme before first paint; the engine's CSP allows exactly this script's hash. */}
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
        <link rel="preload" href="/fonts/InstrumentSans-latin.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body className="min-h-screen">
        <LiveProvider>
          <TooltipProvider delayDuration={300}>
            <Shell>{children}</Shell>
          </TooltipProvider>
        </LiveProvider>
      </body>
    </html>
  );
}
