import { lazy, Suspense } from 'react';
import useAppStore from '../../store/useAppStore';

const PreviewPanel = lazy(() => import('./PreviewPanel'));

function PolymorphicPanel() {
  const panelMode = useAppStore((s) => s.panelMode);

  if (panelMode === 'idle') {
    return <div className="polymorphic-panel" />;
  }

  return (
    <div className="polymorphic-panel">
      <div className="panel-view active">
        <Suspense fallback={null}>
          <PreviewPanel />
        </Suspense>
      </div>
    </div>
  );
}

export default PolymorphicPanel;
