import { buildItemDerivations } from './itemsIndex.js';

export const createBaseState = ({
  historyRecentSearches = [],
  collectionRecentSearches = [],
  historyStreamEnabled = true,
} = {}) => {
  const itemDerivations = buildItemDerivations([]);
  return {
    // ========== 历史数据 ==========
    items: [],
    ...itemDerivations,
    loading: true,
    hasMore: true,
    loadingMore: false,
    historyLoadStopReason: null,
    itemsRevision: 0,
    deletedItemIds: [],

    // ========== 右栏面板状态机 ==========
    // 'idle' | 'preview' | 'compare'
    panelMode: 'idle',
    previewItem: null,
    previewReturnMode: 'preview',
    previewReturnViewMode: 'left',
    compareCandidateIds: [],
    compareItemIds: [],
    compareSourceItems: [],

    // ========== 搜索/筛选 ==========
    searchQuery: '',
    debouncedSearchQuery: '',
    historyRecentSearches,
    collectionSearchQuery: '',
    collectionSelectedType: 'all',
    collectionRecentSearches,
    selectedType: 'all',
    selectedTags: [],
    collectionSelectedTags: [],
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
    lastCopyFailureReason: null,
    generatingAI: null,
    generatingAiIds: [],
    ocrProcessing: null,
    ocrProcessingIds: [],
    showSettings: false,
    settingsInitialTab: null,
    isAlwaysOnTop: false,
    isOrderLocked: false,
    isMiniMode: false,
    rightPanelBeforeMini: null,

    // ========== 配置 ==========
    aiEnabled: false,
    ocrEnabled: false,
    themeMode: 'system',
    lockStatusLoaded: false,
    isLocked: true,
    hasPassword: false,
    lockEpoch: 0,
    rightPanelEnabled: true,
    historyStreamEnabled,
    autoPasteOnDoubleClick: false,
    copyQollectSourceItems: false,
    lastCopyWasAutoPaste: false,
    historyTagShortcutEnabled: true,
    autoCleanupEnabled: true,
    cleanupMaxItems: 50000,
    cleanupMaxAgeDays: 90,
    textChunkSplitterEnabled: false,

    // ========== 备注编辑 ==========
    editingNoteId: null,
    editNote: '',

    // ========== 标签管理 ==========
    addingTagItemId: null,
    newTagInput: '',

    // ========== 编辑弹窗与快速便签 ==========
    isQuickInputOpen: false,
    showEditModal: false,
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
    shareConfig: null,

    // ========== 邮件中继 ==========
    emailRelayConfig: null,
    emailRelayEnabled: false,
  };
};
