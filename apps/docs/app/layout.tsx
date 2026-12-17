import type { Metadata, Viewport } from 'next';
import { BloxwapSans as sans } from '@bloxwap/font/sans';
import { BloxwapMono as mono } from '@bloxwap/font/mono';
import type { ReactNode } from 'react';
import { Provider } from '@/components/provider';
import { basePath, siteUrl } from '@/lib/site';
import { homeSocial, socialImagePath, socialMetadata } from '@/lib/social';
import './global.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0a0a0a',
  colorScheme: 'dark',
};

export const metadata: Metadata = {
  metadataBase: new URL(`${siteUrl}${basePath}/`),
  title: { default: 'Bloxwap Chart SDK — Financial charts for your interface', template: '%s · Bloxwap Chart SDK' },
  description: homeSocial.description,
  icons: { icon: [{ url: `${basePath}/icon.svg`, type: 'image/svg+xml' }] },
  ...socialMetadata({ ...homeSocial, path: '/', imagePath: socialImagePath() }),
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" dir="ltr" suppressHydrationWarning className={`${sans.variable} ${mono.variable} dark`} style={{ colorScheme: 'dark' }}>
    <body className="flex min-h-screen flex-col antialiased">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <link rel="service-desc" type="application/json" href={`${basePath}/openapi.json`} />
      <Provider>{children}</Provider>
    </body>
  </html>;
}
