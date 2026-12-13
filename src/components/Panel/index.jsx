import { lazy, Suspense } from 'react';
import useAppStore from '../../store/useAppStore';

const PreviewPanel = lazy(() => import('./PreviewPanel'));
const ComparePanel = lazy(() => import('./ComparePanel'));

function PolymorphicPanel() {
  const panelMode = useAppStore((s) => s.panelMode);

  if (panelMode === 'idle') {
    return <div className="polymorphic-panel" />;
  }

  return (
    <div className="polymorphic-panel">
      {panelMode === 'compare' ? (
        <div className="panel-view active">
          <Suspense fallback={null}>
            <ComparePanel />
          </Suspense>
        </div>
      ) : (
        <div className="panel-view active">
          <Suspense fallback={null}>
            <PreviewPanel />
          </Suspense>
        </div>
      )}
    </div>
  );
}

export default PolymorphicPanel;
