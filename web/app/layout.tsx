import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans_KR } from 'next/font/google';
import './globals.css';

import { PersonaProvider } from '@/lib/persona-context';
import LayoutShell from '@/components/LayoutShell';

// IBM Plex Sans KR for the interface, IBM Plex Mono for ids, codes and
// figures. Weights are limited to the three the design uses (400 / 500 / 600).
const ui = IBM_Plex_Sans_KR({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
  variable: '--font-ui',
});

const code = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
  variable: '--font-code',
});

export const metadata: Metadata = {
  title: 'Ontology MFG — AMZN Tech Hi-Tech 데모',
  description: 'AWS Bedrock + Neptune + OpenSearch 기반 의미 검색 / 대화형 에이전트 / 12 시나리오 × 5 페르소나',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className={`${ui.variable} ${code.variable} dark`}>
      <body className="font-sans antialiased h-screen overflow-hidden bg-ink-950 text-ink-100">
        <PersonaProvider>
          {/* LayoutShell branches on pathname: /manny renders a minimal
              chrome-free shell (chat-only popup); other paths render the
              standard 3-zone shell with Sidebar + top bar + FloatingChat. */}
          <LayoutShell>{children}</LayoutShell>
        </PersonaProvider>
      </body>
    </html>
  );
}
