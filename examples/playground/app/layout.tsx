import type { ReactNode } from 'react';
import './playground.css';

export const metadata = {
  title: 'Taible Playground',
  description: 'Interactive examples of Taible for React.',
};

const NAV: { href: string; label: string; lang?: string }[] = [
  { href: '/operations', label: '案件管理', lang: 'ja' },
  { href: '/insights', label: '販売分析', lang: 'ja' },
  { href: '/async', label: '100万行', lang: 'ja' },
  { href: '/export', label: 'ファイル入出力', lang: 'ja' },
  { href: '/kitchen-sink', label: 'Kitchen Sink' },
  { href: '/binding', label: 'Data Binding' },
  { href: '/editors', label: 'Editors & Validation' },
  { href: '/formatting', label: 'Formatting & Status Bar' },
  { href: '/data-ops', label: 'Sort / Filter / Find' },
  { href: '/columns', label: 'Column Settings' },
  { href: '/print', label: 'Print Static Table' },
  { href: '/formulas', label: 'Formulas & Spill' },
  { href: '/spill', label: 'Dynamic Arrays' },
  { href: '/pivot', label: 'Pivot Table' },
  { href: '/charts', label: 'Charts & Sparklines' },
  { href: '/master-detail', label: 'Master / Detail' },
  { href: '/freeze', label: 'Freeze & Resize' },
  { href: '/fullscreen', label: 'Full-size Grid' },
  { href: '/themes', label: 'Themes & Density' },
  { href: '/data', label: 'Live Neon Data' },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', color: '#1f2933' }}>
        <nav className="pg-nav" aria-label="Playground">
          <a href="/" data-testid="nav-home" aria-label="Taible home" className="pg-home">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
              <path d="M1 1h18v5H1zM1 8h5v11H1zM8 8h5v11H8zM15 8h4v11h-4z"/>
            </svg>
            Taible
          </a>
          <div className="pg-links">
            {NAV.map(({ href, label, lang }) => (
              <a key={href} href={href} lang={lang} data-testid={`nav-${href.slice(1)}`}>{label}</a>
            ))}
          </div>
        </nav>
        {children}
      </body>
    </html>
  );
}
