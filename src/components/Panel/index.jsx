import { lazy, Suspense } from 'react';
import useAppStore from '../../store/useAppStore';
import PreviewPanel from './PreviewPanel';

const ComparePanel = lazy(() => import('./ComparePanel'));
const TimelinePanel = lazy(() => import('./TimelinePanel'));

function PolymorphicPanel() {
  const panelMode = useAppStore(s => s.panelMode);

  return (
    <div className="polymorphic-panel">
      {panelMode === 'compare' ? (
        <div className="panel-view active">
          <Suspense fallback={null}>
            <ComparePanel />
          </Suspense>
        </div>
      ) : panelMode === 'timeline' ? (
        <div className="panel-view active">
          <Suspense fallback={null}>
            <TimelinePanel />
          </Suspense>
        </div>
      ) : (
        <div className="panel-view active">
          <PreviewPanel />
        </div>
      )}
    </div>
  );
}

export default PolymorphicPanel;
