import { invoke } from '@tauri-apps/api/core';
import { uploadToRelay } from '../../share/providers.js';
import { encryptPayload } from '../../share/crypto.js';
import { hydrateItemIfNeeded } from './itemHydration.js';
import { getShareCache, saveShareCache } from './shareCache.js';

export const createShareActions = (set, get) => {
  let shareRequestSeq = 0;
  let activeUploadController = null;

  const abortActiveUpload = () => {
    if (activeUploadController) {
      try {
        activeUploadController.abort();
      } catch {
        // Ignore abort errors.
      }
      activeUploadController = null;
    }
  };

  const cancelShareRequests = () => {
    abortActiveUpload();
    shareRequestSeq += 1;
  };

  const prepareShareForItem = async (item, { skipCache = false } = {}) => {
    abortActiveUpload();
    const requestSeq = ++shareRequestSeq;
    const latestItem = (item?.id && get().itemsById?.get(item.id)) || item;
    if (!latestItem?.id) return;

    set({
      shareModalItem: latestItem,
      shareResult: null,
      shareLoading: true,
      shareError: null,
      sharePendingConfirm: false,
      sharePendingData: null,
      shareConfig: null,
    });

    try {
      const config = await invoke('get_share_config');
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem.id) return;

      if (!skipCache) {
        const cached = getShareCache(latestItem, 'Relay', config?.relay_url);
        if (cached) {
          const qrCode = await invoke('generate_qr', { text: cached.url });
          if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem.id) return;
          set({
            shareResult: { method: 'CloudUpload', qr_code: qrCode, url: cached.url },
            shareLoading: false,
            shareConfig: config,
          });
          return;
        }
      }

      const itemData = await invoke('get_item_share_data', { itemId: latestItem.id });
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem.id) return;
      if (!itemData || typeof itemData !== 'object') {
        throw new Error('Share data unavailable');
      }
      if (itemData.method === 'LocalQr') {
        set({ shareResult: itemData, shareLoading: false, shareConfig: config });
        return;
      }

      set({
        shareLoading: false,
        sharePendingConfirm: true,
        sharePendingData: itemData,
        shareConfig: config,
      });
    } catch (error) {
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem.id) return;
      set({ shareError: String(error), shareLoading: false });
    }
  };

  return {
    cancelShareRequests,

    openShareModal: async (item) => {
      await prepareShareForItem(item, { skipCache: false });
    },

    confirmShareUpload: async () => {
      const { shareModalItem: item, sharePendingData: itemData, shareConfig } = get();
      if (!item?.id || !itemData) return;

      abortActiveUpload();
      const requestSeq = ++shareRequestSeq;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      activeUploadController = controller;
      set({ sharePendingConfirm: false, shareLoading: true, shareError: null });

      try {
        // Hydrate light/truncated items before encrypting so we never upload a clipped prefix.
        const fullItem = await hydrateItemIfNeeded(item);
        if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

        const itemType = fullItem.type_ || fullItem.type || 'text';
        const isBinaryMedia = itemType === 'image' || itemType === 'file';
        if (!isBinaryMedia && fullItem.content_truncated) {
          throw new Error('Unable to load complete item content for sharing');
        }

        // For binary media re-read authoritative share data if needed; for text/link/code
        // always encrypt freshly hydrated `fullItem.content` (never stale `itemData.data_base64`).
        let binaryBase64 = null;
        let filename = itemData.filename;
        if (isBinaryMedia) {
          const freshShareData = await invoke('get_item_share_data', { itemId: fullItem.id }).catch(() => itemData);
          if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;
          binaryBase64 = freshShareData?.data_base64 || itemData.data_base64;
          filename = freshShareData?.filename || itemData.filename;
        }

        const encrypted = await encryptPayload({
          text: isBinaryMedia ? null : fullItem.content,
          dataBase64: binaryBase64,
          type: itemType,
          filename,
        });

        const { downloadUrl, ttlSeconds } = await uploadToRelay(
          shareConfig?.relay_url,
          encrypted,
          { signal: controller?.signal },
        );
        if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

        const qrCode = await invoke('generate_qr', { text: downloadUrl });
        if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

        // Cache strictly in volatile session memory (never persist #keyB64 in SQLite).
        saveShareCache(fullItem, 'Relay', downloadUrl, ttlSeconds, shareConfig?.relay_url);

        set({
          shareResult: { method: 'CloudUpload', qr_code: qrCode, url: downloadUrl },
          shareLoading: false,
        });
      } catch (error) {
        if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;
        set({
          shareError: String(error),
          shareLoading: false,
          sharePendingConfirm: true,
        });
      } finally {
        if (activeUploadController === controller) {
          activeUploadController = null;
        }
      }
    },

    closeShareModal: () => {
      cancelShareRequests();
      set({
        shareModalItem: null,
        shareResult: null,
        shareLoading: false,
        shareError: null,
        sharePendingConfirm: false,
        sharePendingData: null,
        shareConfig: null,
      });
    },

    retryShare: async () => {
      const { shareModalItem: item } = get();
      if (!item?.id) return;
      await prepareShareForItem(item, { skipCache: false });
    },
  };
};
