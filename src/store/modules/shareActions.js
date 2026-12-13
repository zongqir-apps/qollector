import { invoke } from '@tauri-apps/api/core';
import { uploadToRelay } from '../../share/providers';
import { encryptPayload } from '../../share/crypto';
import { hydrateItemIfNeeded } from './itemHydration';
import { applyItemPatchToState } from './itemPatchHelper.js';
import { getShareCache, saveShareCache } from './shareCache';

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

export const createShareActions = (set, get) => ({
  openShareModal: async (item) => {
    abortActiveUpload();
    const requestSeq = ++shareRequestSeq;
    const latestItem = (item?.id && get().itemsById?.get(item.id)) || item;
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
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem?.id) return;

      // Check cache first (must match relay_url + content_hash/updated_at)
      const cached = getShareCache(latestItem, 'Relay', config?.relay_url);
      if (cached) {
        const qrCode = await invoke('generate_qr', { text: cached.url });
        if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem?.id) return;
        set({
          shareResult: { method: 'CloudUpload', qr_code: qrCode, url: cached.url },
          shareLoading: false,
          shareConfig: config,
        });
        return;
      }

      // Step 1: get item share data (returns LocalQr directly for short text)
      const itemData = await invoke('get_item_share_data', { itemId: latestItem.id });
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== latestItem?.id) return;
      if (itemData.method === 'LocalQr') {
        set({ shareResult: itemData, shareLoading: false, shareConfig: config });
        return;
      }

      // NeedUpload: show confirmation for E2EE cloud sharing
      set({
        shareLoading: false,
        sharePendingConfirm: true,
        sharePendingData: itemData,
        shareConfig: config,
      });
    } catch (error) {
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item?.id) return;
      set({ shareError: String(error), shareLoading: false });
    }
  },

  confirmShareUpload: async () => {
    const { shareModalItem: item, sharePendingData: itemData, shareConfig } = get();
    if (!item || !itemData) return;

    abortActiveUpload();
    const requestSeq = ++shareRequestSeq;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeUploadController = controller;
    set({ sharePendingConfirm: false, shareLoading: true, shareError: null });

    try {
      // Hydrate light/truncated items before encrypting so we never share a clipped prefix.
      const fullItem = await hydrateItemIfNeeded(item);
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

      // 1. Client-side AES-256-GCM encryption
      const itemType = fullItem.type_ || fullItem.type || 'text';
      const encrypted = await encryptPayload({
        text: itemType === 'image' || itemType === 'file' ? null : fullItem.content,
        dataBase64: itemData.data_base64,
        type: itemType,
        filename: itemData.filename,
      });

      // 2. Upload to E2EE Relay (with abort & timeout protection)
      const { downloadUrl, ttlSeconds } = await uploadToRelay(
        shareConfig?.relay_url,
        encrypted,
        { signal: controller?.signal },
      );
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

      // 3. Generate QR code for the complete URL with #KEY
      const qrCode = await invoke('generate_qr', { text: downloadUrl });
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;

      const updatedMetadata = await saveShareCache(
        fullItem,
        'Relay',
        downloadUrl,
        ttlSeconds,
        shareConfig?.relay_url,
      );
      if (updatedMetadata) {
        set((state) => applyItemPatchToState(state, fullItem.id, {
          metadata: updatedMetadata,
        }));
      }

      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;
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
    abortActiveUpload();
    shareRequestSeq += 1;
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
    const { shareModalItem: item, sharePendingData } = get();
    if (!item) return;

    if (sharePendingData) {
      set({ shareResult: null, shareError: null, sharePendingConfirm: true, shareLoading: false });
      return;
    }

    const requestSeq = ++shareRequestSeq;
    set({ shareResult: null, shareLoading: true, shareError: null });
    try {
      const config = await invoke('get_share_config');
      const itemData = await invoke('get_item_share_data', { itemId: item.id });
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;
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
      if (requestSeq !== shareRequestSeq || get().shareModalItem?.id !== item.id) return;
      set({ shareError: String(error), shareLoading: false });
    }
  },
});
