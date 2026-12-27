import { AlertTriangle, HardDrive, Home, Settings, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NAV_ITEMS, type AppRoute, type ViewName } from './routes';
import { DISCLAIMER_TEXT } from '../types/models';
import { formatBytes } from '../utils/mathUtils';
import type { StorageUsage } from '../features/common/useStorageEstimate';
import { SettingsPanel } from '../features/settings/SettingsPanel';

interface ShellProps {
  route: AppRoute;
  storage: StorageUsage;
  onNavigate: (view: ViewName) => void;
  onHome: () => void;
  children: ReactNode;
}

export function Shell({ route, storage, onNavigate, onHome, children }: ShellProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const inSession = route.sessionId !== null;

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <button type="button" className="flex min-h-11 items-center gap-2.5 rounded-xl pr-2 text-left" onClick={onHome} aria-label="Ulto home">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-accent">
              <Wrench size={19} />
            </span>
            <span>
              <span className="block text-base leading-tight font-extrabold tracking-tight text-ink">Ulto</span>
              <span className="hidden text-[10px] leading-tight font-semibold tracking-[0.12em] text-muted uppercase sm:block">
                Repair memory
              </span>
            </span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <span
              className={`flex min-h-9 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                storage.warning ? 'bg-danger-soft text-danger' : 'bg-card text-muted'
              }`}
              title={
                storage.quota > 0
                  ? `${Math.round(storage.percent)}% of ${formatBytes(storage.quota)} used on this device`
                  : 'Local storage usage'
              }
            >
              {storage.warning ? <AlertTriangle size={14} /> : <HardDrive size={14} />}
              <span className="mono">
                {storage.quota > 0 ? `${Math.round(storage.percent)}% stored` : 'Local only'}
              </span>
            </span>
            {inSession ? (
              <button type="button" className="btn-ghost min-h-10 min-w-10 rounded-xl px-2.5 py-2" onClick={onHome} aria-label="All sessions" title="All sessions">
                <Home size={19} />
              </button>
            ) : null}
            <button
              type="button"
              className="btn-ghost min-h-10 min-w-10 rounded-xl px-2.5 py-2"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings and safety information"
              title="Settings & safety"
            >
              <Settings size={19} />
            </button>
          </div>
        </div>

        {inSession ? (
          <nav aria-label="Session views" className="mx-auto w-full max-w-6xl px-2 pb-2 sm:px-4">
            <div className="flex gap-1 overflow-x-auto rounded-xl bg-card p-1">
              {NAV_ITEMS.map((item) => {
                const active = route.view === item.view;
                return (
                  <button
                    key={item.view}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onNavigate(item.view)}
                    className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                      active ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="no-print border-t border-line bg-card/60">
        <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6">
          <p className="text-[11px] leading-relaxed text-muted">{DISCLAIMER_TEXT}</p>
          <p className="mt-1.5 text-[11px] text-muted">
            Ulto v3.0 · Local-first PWA · Frame analysis stays in browser memory (160×120 zero-mean luminance).
          </p>
        </div>
      </footer>

      {settingsOpen ? <SettingsPanel storage={storage} onClose={() => setSettingsOpen(false)} /> : null}
    </div>
  );
}
