import { useEffect, useState } from 'react';
import { CaptureWorkspace } from '../features/capture/CaptureWorkspace';
import { useStorageEstimate } from '../features/common/useStorageEstimate';
import { PartsLedgerView } from '../features/partsLedger/PartsLedgerView';
import { ReassemblyStepView } from '../features/reassembly/ReassemblyStepView';
import { PrintableReportView } from '../features/reports/PrintableReportView';
import { SessionListView } from '../features/sessions/SessionListView';
import { StepTimelineView } from '../features/timeline/StepTimelineView';
import type { ViewName } from './routes';
import { useHashRoute } from './routes';
import { Shell } from './Shell';

export function App() {
  const [route, go] = useHashRoute();
  const [storageTick, setStorageTick] = useState(0);
  const storage = useStorageEstimate(storageTick);

  // Refresh the storage gauge whenever the route changes (new data was likely stored).
  useEffect(() => {
    setStorageTick((t) => t + 1);
  }, [route.view, route.sessionId]);

  const goHome = (): void => go({ view: 'home', sessionId: null });
  const openSession = (id: string, view: ViewName): void => go({ view, sessionId: id });
  const navigateInSession = (view: ViewName): void => {
    if (view === 'home' || !route.sessionId) {
      goHome();
      return;
    }
    go({ view, sessionId: route.sessionId });
  };

  const sessionId = route.sessionId;
  let content;
  if (!sessionId || route.view === 'home') {
    content = <SessionListView onOpenSession={openSession} />;
  } else {
    switch (route.view) {
      case 'capture':
        content = <CaptureWorkspace key={sessionId} sessionId={sessionId} onNavigate={navigateInSession} />;
        break;
      case 'parts':
        content = <PartsLedgerView sessionId={sessionId} onNavigate={navigateInSession} />;
        break;
      case 'reassembly':
        content = <ReassemblyStepView key={sessionId} sessionId={sessionId} onNavigate={navigateInSession} />;
        break;
      case 'report':
        content = <PrintableReportView sessionId={sessionId} onNavigate={navigateInSession} />;
        break;
      case 'timeline':
      default:
        content = <StepTimelineView key={sessionId} sessionId={sessionId} onNavigate={navigateInSession} />;
        break;
    }
  }

  return (
    <Shell route={route} storage={storage} onNavigate={navigateInSession} onHome={goHome}>
      {content}
    </Shell>
  );
}
