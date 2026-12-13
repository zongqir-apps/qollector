import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, ChevronLeft, Calendar } from 'lucide-react';
import useAppStore from '../../store/useAppStore';
import TimelineChart from './TimelineChart';
import TimelineSummary from './TimelineSummary';

function TimelinePanel() {
  const { t } = useTranslation();

  const timelineDate = useAppStore(s => s.timelineDate);
  const timelineItems = useAppStore(s => s.timelineItems);
  const timelineSummary = useAppStore(s => s.timelineSummary);
  const timelineSummaryLoading = useAppStore(s => s.timelineSummaryLoading);
  const timelineSummaryError = useAppStore(s => s.timelineSummaryError);
  const timelineLoading = useAppStore(s => s.timelineLoading);
  const timelineError = useAppStore(s => s.timelineError);
  const aiEnabled = useAppStore(s => s.aiEnabled);
  const switchTimelineDate = useAppStore(s => s.switchTimelineDate);
  const generateTimelineSummary = useAppStore(s => s.generateTimelineSummary);
  const backFromPreview = useAppStore(s => s.backFromPreview);

  const handleBackToWorkbench = () => {
    backFromPreview();
  };

  const handleDateSwitch = (date) => {
    switchTimelineDate(date);
  };

  return (
    <div className="timeline-panel">
      <div className="timeline-header">
        <button
          className="timeline-back-btn"
          onClick={handleBackToWorkbench}
          title={t('workbench.backToWorkbenchFromTimeline')}
        >
          <ChevronLeft size={16} />
          <span>{t('workbench.backToWorkbench')}</span>
        </button>
        <div className="timeline-title">
          <Clock size={18} />
          <span>{t('workbench.timelineTitle')}</span>
        </div>
      </div>

      <div className="timeline-date-switcher">
        <button
          className={`timeline-date-btn ${timelineDate === 'today' ? 'active' : ''}`}
          onClick={() => handleDateSwitch('today')}
        >
          <Calendar size={14} />
          <span>{t('workbench.today')}</span>
        </button>
        <button
          className={`timeline-date-btn ${timelineDate === 'yesterday' ? 'active' : ''}`}
          onClick={() => handleDateSwitch('yesterday')}
        >
          <Calendar size={14} />
          <span>{t('workbench.yesterday')}</span>
        </button>
      </div>

      {timelineLoading && (
        <div className="timeline-loading">
          <div className="timeline-loading-spinner" />
          <span>{t('app.loading')}</span>
        </div>
      )}

      {!timelineLoading && timelineError && (
        <div className="timeline-error">
          <span>{timelineError}</span>
        </div>
      )}

      {!timelineLoading && !timelineError && timelineItems.length === 0 && (
        <div className="timeline-empty">
          <Clock size={48} strokeWidth={1} />
          <div className="timeline-empty-text">{t('workbench.noDataForDate')}</div>
        </div>
      )}

      {!timelineLoading && !timelineError && timelineItems.length > 0 && (
        <div className="timeline-content">
          <TimelineSummary
            summary={timelineSummary}
            loading={timelineSummaryLoading}
            error={timelineSummaryError}
            aiEnabled={aiEnabled}
            onRetry={() => {
              const targetDate = timelineDate === 'yesterday'
                ? new Date(Date.now() - 24 * 60 * 60 * 1000)
                : new Date();
              const key = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}-${String(targetDate.getDate()).padStart(2, '0')}`;
              void generateTimelineSummary(timelineItems, key);
            }}
          />
          <TimelineChart items={timelineItems} />
        </div>
      )}
    </div>
  );
}

export default TimelinePanel;
