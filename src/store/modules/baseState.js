import { buildItemDerivations } from './itemsIndex';

export const createBaseState = ({
  initialHistorySnapshot,
  historyRecentSearches,
  collectionRecentSearches,
  historyStreamEnabled,
}) => {
  const itemDerivations = buildItemDerivations(initialHistorySnapshot);
  return {
    // ========== 历史数据 ==========
    items: initialHistorySnapshot,
    ...itemDerivations,
    loading: initialHistorySnapshot.length === 0,
    hasMore: true,
    loadingMore: false,
    historyLoadStopReason: null,
    itemsRevision: 0,
    deletedItemIds: [],

    // ========== 右栏面板状态机 ==========
    // 'idle' | 'preview' | 'compare' | 'timeline'
    panelMode: 'idle',
    previewItem: null,
    previewReturnMode: 'preview',
    previewReturnViewMode: 'left',
    compareCandidateIds: [],
    compareItemIds: [],
    compareSourceItems: [],

    // ========== 时间旅行状态 ==========
    timelineDate: 'today', // 'today' | 'yesterday'
    timelineItems: [],
    timelineSummary: null,
    timelineSummaryLoading: false,
    timelineSummaryError: null,
    timelineLoading: false,
    timelineError: null,
    timelineSummaryCache: {},

    // ========== 搜索/筛选 ==========
    searchQuery: '',
    debouncedSearchQuery: '',
    historyRecentSearches,
    collectionSearchQuery: '',
    collectionRecentSearches,
    selectedType: 'all',
    selectedTags: [],
    showFavoritesOnly: false,
    showTagFilter: false,
    tagSearchQuery: '',

    // ========== 多选状态 ==========
    selectedItemIds: [],

    // ========== keyboard focus ==========
    focusedIndex: -1,

    // ========== UI 状态 ==========
    copiedItemId: null,
    copyFeedbackSource: null,
    copyFeedbackToken: 0,
    generatingAI: null,
    ocrProcessing: null,
    showSettings: false,
    settingsInitialTab: null,
    isAlwaysOnTop: false,
    isOrderLocked: false,
    isMiniMode: false,
    workbenchPanelBeforeMini: null,

    // ========== 配置 ==========
    aiEnabled: false,
    ocrEnabled: false,
    themeMode: 'system',
    lockStatusLoaded: false,
    isLocked: true,
    hasPassword: false,
    workbenchPanelEnabled: true,
    historyStreamEnabled,
    autoPasteOnDoubleClick: false,
    copyOnSelectEnabled: false,
    copyOnSelectDoubleClickEnabled: true,
    copyOnSelectSmartReplaceEnabled: true,
    copyOnSelectKeyFallbackEnabled: false,
    copyQollectSourceItems: false,
    filterNoiseDigitsEnabled: true,
    ignoreSensitiveClipboardEnabled: true,
    collapseDuplicateItemsEnabled: true,
    lastCopyWasAutoPaste: false,
    historyTagShortcutEnabled: true,
    autoCleanupEnabled: true,
    cleanupMaxItems: 50000,
    cleanupMaxAgeDays: 90,
    startupFavoritesViewEnabled: false,
    autoLayoutSwitchEnabled: true,
    textChunkSplitterEnabled: false,

    // ========== 备注编辑 ==========
    editingNoteId: null,
    editNote: '',

    // ========== 标签管理 ==========
    addingTagItemId: null,
    newTagInput: '',

    // ========== 编辑弹窗 ==========
    showEditModal: false,
    editModalMode: 'new',
    editingItem: null,
    editModalInitialFocus: null,

    // ========== Guided Tour ==========
    tourActive: false,
    tourStep: 0,

    // ========== 分享 ==========
    shareModalItem: null,
    shareResult: null,
    shareLoading: false,
    shareError: null,
    sharePendingConfirm: false,
    sharePendingData: null,
    sharePendingProvider: null,
    shareConfig: null,

    // ========== 邮件中继 ==========
    emailRelayConfig: null,
    emailRelayEnabled: false,
  };
};
