/** Lightweight hash-based navigation for the single-page PWA. */
import { useEffect, useState } from 'react';

export type ViewName = 'home' | 'capture' | 'timeline' | 'parts' | 'reassembly' | 'report';

export interface AppRoute {
  view: ViewName;
  sessionId: string | null;
}

export interface NavItem {
  view: ViewName;
  label: string;
  sessionOnly: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { view: 'timeline', label: 'Timeline', sessionOnly: true },
  { view: 'parts', label: 'Tray', sessionOnly: true },
  { view: 'reassembly', label: 'Reassemble', sessionOnly: true },
  { view: 'capture', label: 'Capture', sessionOnly: true },
  { view: 'report', label: 'Report', sessionOnly: true },
];

const VIEWS: ViewName[] = ['home', 'capture', 'timeline', 'parts', 'reassembly', 'report'];

export function parseHash(hash: string): AppRoute {
  const clean = hash.replace(/^#\/?/, '');
  const parts = clean.split('/').filter(Boolean);
  // #/session/<id>/<view>
  if (parts[0] === 'session' && parts[1]) {
    const viewPart = parts[2];
    const view = VIEWS.find((v) => v === viewPart) ?? 'timeline';
    return { view, sessionId: decodeURIComponent(parts[1]) };
  }
  return { view: 'home', sessionId: null };
}

export function routeToHash(route: AppRoute): string {
  if (route.sessionId) return `#/session/${encodeURIComponent(route.sessionId)}/${route.view}`;
  return '#/home';
}

export function navigate(route: AppRoute): void {
  const hash = routeToHash(route);
  if (window.location.hash !== hash) {
    window.location.hash = hash;
  }
}

export function useHashRoute(): [AppRoute, (route: AppRoute) => void] {
  const [route, setRoute] = useState<AppRoute>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = (): void => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    if (!window.location.hash) {
      window.location.hash = '#/home';
    }
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const go = (next: AppRoute): void => {
    setRoute(next);
    navigate(next);
  };

  return [route, go];
}
