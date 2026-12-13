import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import SettingToggleRow from './primitives/SettingToggleRow';

function ShortcutsSection({
  t,
  generalConfig,
  generalConfigLoaded = true,
  saveShortcutConfig,
  normalizeShortcutText,
  recordingTarget,
  stopShortcutRecording,
  startShortcutRecording,
  onConfigChange,
  getTagShortcutDisplay,
  shortcutError,
  restoreShortcutDefaults,
}) {
  // Keep unsaved text input isolated in a local draft so typing never mutates
  // `generalConfig.toggle_window_shortcut` (breaking patcher rollback snapshots).
  const [shortcutDraftOverride, setShortcutDraftOverride] = useState(null);
  const persistedShortcut = generalConfig.toggle_window_shortcut ?? 'alt+x';
  const shortcutInputValue = shortcutDraftOverride ?? persistedShortcut;

  const commitShortcutDraft = async () => {
    if (shortcutDraftOverride === null) return;
    const normalized = normalizeShortcutText(shortcutDraftOverride) || 'alt+x';
    setShortcutDraftOverride(null);
    if (normalized === normalizeShortcutText(persistedShortcut)) return;
    await saveShortcutConfig({
      ...generalConfig,
      toggle_window_shortcut: normalized,
    });
  };

  return (
    <div className="settings-content">
      <div className="setting-group-title section-title">{t('settings.shortcuts.globalHotkeys')}</div>
      <div className="setting-group">
        <SettingToggleRow
          label={t('settings.shortcuts.toggleWindow')}
          checked={Boolean(generalConfig.toggle_window_shortcut_enabled)}
          disabled={!generalConfigLoaded}
          onChange={async (checked) => {
            await saveShortcutConfig({
              ...generalConfig,
              toggle_window_shortcut_enabled: checked,
            });
          }}
        />
        <div className="sg-row">
          <span>{t('settings.shortcuts.toggleWindowKey')}</span>
          <div className="shortcut-editor">
            <input
              type="text"
              value={shortcutInputValue}
              onChange={(e) => {
                setShortcutDraftOverride(e.target.value);
              }}
              onBlur={() => {
                void commitShortcutDraft();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                } else if (e.key === 'Escape' && shortcutDraftOverride !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  setShortcutDraftOverride(null);
                }
              }}
              className="shortcut-input"
              disabled={!generalConfigLoaded || recordingTarget === 'toggle_window_shortcut'}
              aria-label={t('settings.shortcuts.toggleWindowKey')}
            />
            <button
              type="button"
              className={`shortcut-record-btn ${recordingTarget === 'toggle_window_shortcut' ? 'recording' : ''}`}
              disabled={!generalConfigLoaded}
              onClick={() => {
                setShortcutDraftOverride(null);
                if (recordingTarget === 'toggle_window_shortcut') {
                  stopShortcutRecording();
                } else {
                  startShortcutRecording('toggle_window_shortcut');
                }
              }}
            >
              {recordingTarget === 'toggle_window_shortcut'
                ? t('settings.shortcuts.stopRecording')
                : t('settings.shortcuts.startRecording')}
            </button>
          </div>
        </div>
        <SettingToggleRow
          label={t('settings.shortcuts.tagQuickAdd')}
          checked={Boolean(generalConfig.history_tag_shortcut_enabled)}
          disabled={!generalConfigLoaded}
          onChange={async (checked) => {
            const saved = await saveShortcutConfig({
              ...generalConfig,
              history_tag_shortcut_enabled: checked,
            });
            if (saved && onConfigChange) onConfigChange();
          }}
        />
        <div className="sg-row">
          <span>{t('settings.shortcuts.tagQuickAddKey')}</span>
          <div className="shortcut-editor">
            <input
              type="text"
              value={getTagShortcutDisplay()}
              className="shortcut-input"
              disabled
              readOnly
              aria-label={t('settings.shortcuts.tagQuickAddKey')}
            />
          </div>
        </div>
      </div>
      {recordingTarget && (
        <small className="setting-hint">{t('settings.shortcuts.recordingHint')}</small>
      )}
      <small className="setting-hint">{t('settings.shortcuts.tagQuickAddHint')}</small>
      <small className="setting-hint">{t('settings.shortcuts.platformNotice')}</small>
      {shortcutError && (
        <small className="setting-hint" role="alert">
          <span className="setting-warning">{shortcutError}</span>
        </small>
      )}
      <div className="shortcut-actions">
        <button
          type="button"
          className="shortcut-reset-btn"
          disabled={!generalConfigLoaded}
          onClick={() => {
            setShortcutDraftOverride(null);
            void restoreShortcutDefaults();
          }}
        >
          <span className="shortcut-reset-btn-icon" aria-hidden="true">
            <RotateCcw size={13} />
          </span>
          {t('settings.shortcuts.restoreDefaults')}
        </button>
      </div>
    </div>
  );
}

export default ShortcutsSection;
