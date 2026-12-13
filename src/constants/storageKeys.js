export const HISTORY_SNAPSHOT_STORAGE_KEY = 'qollect-history-snapshot-v1';
export const HISTORY_STREAM_ENABLED_STORAGE_KEY = 'qollect-history-stream-enabled';
export const HISTORY_RECENT_SEARCHES_STORAGE_KEY = 'qollect-history-recent-searches-v1';
export const COLLECTION_RECENT_SEARCHES_STORAGE_KEY = 'qollect-collection-recent-searches-v1';
export const TOUR_COMPLETED_STORAGE_KEY = 'qollect-tour-completed';
export const WINDOW_MODE_STORAGE_KEY = 'qollect-window-mode';
export const WINDOW_NORMAL_SIZE_STORAGE_KEY = 'qollect-window-normal-size';
export const LAYOUT_PRESET_STORAGE_KEY = 'qollect-layout-preset';
export const LAYOUT_PRESET_WIDTHS_STORAGE_KEY = 'qollect-layout-preset-widths';
export const LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY = 'qollect-layout-last-all-split-width';
export const QUICK_NOTE_DRAFT_STORAGE_KEY = 'qollect-quick-input-draft-v1';
export const QUICK_NOTE_COLOR_STORAGE_KEY = 'qollect-quick-note-color-v1';
export const GLASS_STORAGE_KEY = 'qollect-glass-opacity';
export const ACCENT_STORAGE_KEY = 'qollect_accent_color';
export const RELEASE_NOTES_SEEN_VERSION_KEY = 'qollect-release-notes-seen-v1';
export const AI_CUSTOM_ACTIONS_STORAGE_KEY = 'qollect_ai_custom_actions_v3';
export const AI_PRESET_OVERRIDES_STORAGE_KEY = 'qollect_ai_preset_overrides_v3';
export const AI_LEGACY_CUSTOM_ACTIONS_V2_STORAGE_KEY = 'qollect_ai_custom_actions_v2';

// Legacy compatibility: retired view/workbench keys purged on data reset / lock scrub.
export const LEGACY_CLEANUP_STORAGE_KEYS = Object.freeze([
  'qollect-filter-views-v1',
  'qollect-workbench-filter-views-v1',
  'qollect-workbench-recent-searches-v1',
  'qollect-active-workbench-id-v1',
  'qollect-workbench-filter-collapsed-v1',
  'qollect-workbench-primary-action-v1',
  'qollect-workbench-search-scope-v1',
]);
