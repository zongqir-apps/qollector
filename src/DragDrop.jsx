import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useTranslation } from 'react-i18next';
import { INTERNAL_DRAG_MIME } from './constants/dragDrop';
import { hasActiveModalOverlay, isEditableElement } from './utils/domHelpers';
import './DragDrop.css';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp']);
const SELF_DRAG_TEMP_SEGMENT_RE = /(?:^|[\\/])(qollect_drag_text|qollect_drag_links)(?:[\\/]|$)/i;

function normalizeUniqueStrings(values) {
  return Array.from(new Set((values || []).map((value) => String(value || '').trim()).filter(Boolean)));
}

function isImagePath(filePath) {
  const ext = filePath.split('.').pop()?.toLowerCase();
  return Boolean(ext) && IMAGE_EXTENSIONS.has(ext);
}

function getTransferTypes(dataTransfer) {
  if (!dataTransfer?.types) return new Set();
  return new Set(Array.from(dataTransfer.types).map((type) => type.toLowerCase()));
}

function canHandleExternalDrop(event, internalDragActive) {
  const dataTransfer = event.dataTransfer;
  if (!dataTransfer) return false;
  if (internalDragActive) return false;
  if (document.documentElement.hasAttribute('data-internal-drag')) return false;
  if (hasActiveModalOverlay()) return false;
  if (isEditableElement(event.target)) return false;

  const types = getTransferTypes(dataTransfer);
  const hasFiles = types.has('files') || (dataTransfer.files?.length ?? 0) > 0;
  if (hasFiles) return false;
  if (types.has(INTERNAL_DRAG_MIME)) return false;

  return true;
}

function normalizeTextByMime(raw, mimeType) {
  const normalizedMime = (mimeType || '').toLowerCase();
  if (!raw) return '';

  if (normalizedMime.includes('uri-list')) {
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .join('\n');
  }

  if (normalizedMime.includes('html')) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(raw, 'text/html');
    return doc.body?.textContent?.trim() || '';
  }

  return raw;
}

function getTransferItemString(item) {
  return new Promise((resolve) => {
    try {
      item.getAsString((value) => resolve({ raw: value || '', type: item.type || '' }));
    } catch {
      resolve({ raw: '', type: item.type || '' });
    }
  });
}

/**
 * Snapshot all DataTransfer data synchronously inside the drop event turn before awaiting,
 * because browsers clear DataTransferItemList once the dispatch turn ends.
 */
function extractDroppedText(dataTransfer) {
  if (!dataTransfer) return Promise.resolve('');

  const directTypes = [
    'text/plain',
    'text',
    'Text',
    'text/uri-list',
    'URL',
    'text/html',
  ];

  for (const type of directTypes) {
    const raw = dataTransfer.getData(type);
    if (!raw || !raw.trim()) continue;
    const normalized = normalizeTextByMime(raw, type);
    if (normalized && normalized.trim()) {
      return Promise.resolve(normalized);
    }
  }

  const dynamicTypes = Array.from(dataTransfer.types || []);
  for (const type of dynamicTypes) {
    const raw = dataTransfer.getData(type);
    if (!raw || !raw.trim()) continue;
    const normalized = normalizeTextByMime(raw, type);
    if (normalized && normalized.trim()) {
      return Promise.resolve(normalized);
    }
  }

  // Trigger all `getAsString` calls synchronously while the DataTransfer is still live.
  const stringItemPromises = Array.from(dataTransfer.items || [])
    .filter((item) => item?.kind === 'string')
    .map((item) => getTransferItemString(item));

  if (stringItemPromises.length === 0) {
    return Promise.resolve('');
  }

  return Promise.all(stringItemPromises).then((entries) => {
    for (const entry of entries) {
      const normalized = normalizeTextByMime(entry.raw, entry.type);
      if (normalized && normalized.trim()) {
        return normalized;
      }
    }
    return '';
  });
}

function DragDrop({ onItemAdded }) {
  const { t } = useTranslation();
  const [isDragging, setIsDragging] = useState(false);

  const onItemAddedRef = useRef(onItemAdded);
  useEffect(() => {
    onItemAddedRef.current = onItemAdded;
  }, [onItemAdded]);

  const cleanupRef = useRef(null);
  const nativeDropDragActiveRef = useRef(false);
  const domDragActiveRef = useRef(false);
  const domDragIdleTimerRef = useRef(null);
  const internalDragActiveRef = useRef(false);

  useEffect(() => {
    let disposed = false;

    const updateDraggingState = () => {
      if (disposed) return;
      setIsDragging(nativeDropDragActiveRef.current || domDragActiveRef.current);
    };

    const setDomDragActive = (active) => {
      if (domDragActiveRef.current === active) return;
      domDragActiveRef.current = active;
      updateDraggingState();
    };

    const clearDomDragTimer = () => {
      if (domDragIdleTimerRef.current) {
        clearTimeout(domDragIdleTimerRef.current);
        domDragIdleTimerRef.current = null;
      }
    };

    const touchDomDrag = () => {
      setDomDragActive(true);
      clearDomDragTimer();
      domDragIdleTimerRef.current = setTimeout(() => {
        setDomDragActive(false);
      }, 120);
    };

    const addDroppedPathItems = async (paths) => {
      const uniquePaths = normalizeUniqueStrings(paths);
      if (uniquePaths.length === 0) {
        return 0;
      }

      let insertedCount = 0;

      for (const filePath of uniquePaths) {
        if (disposed) break;
        if (SELF_DRAG_TEMP_SEGMENT_RE.test(filePath)) {
          continue;
        }
        if (isImagePath(filePath)) {
          try {
            await invoke('add_image_file', {
              filePath,
              dedupeByHash: true,
              autoFavorite: true,
            });
            insertedCount += 1;
          } catch (error) {
            console.error('failed to add dropped image file:', error);
          }
          continue;
        }

        try {
          await invoke('add_clipboard_item_manual', {
            contentType: 'file',
            content: filePath,
            autoFavorite: true,
            dedupeByHash: true,
          });
          insertedCount += 1;
        } catch (error) {
          console.error('failed to add dropped file path:', error);
        }
      }

      if (insertedCount > 0 && !disposed) {
        onItemAddedRef.current?.();
      }

      return insertedCount;
    };

    const handleDroppedText = async (content) => {
      const normalized = content.trim();
      if (!normalized || disposed) return false;

      await invoke('add_clipboard_item_manual', {
        contentType: 'text',
        content: normalized,
        autoFavorite: true,
        dedupeByHash: true,
      });

      if (!disposed) {
        onItemAddedRef.current?.();
      }
      return true;
    };

    const setupDropListeners = async () => {
      const appWindow = getCurrentWindow();

      const unlistenTauriDrop = await appWindow.onDragDropEvent(async (event) => {
        if (disposed) return;
        // Skip Tauri native drag events during internal drag or when a modal overlay is open.
        if (
          internalDragActiveRef.current
          || document.documentElement.hasAttribute('data-internal-drag')
          || hasActiveModalOverlay()
        ) {
          if (nativeDropDragActiveRef.current) {
            nativeDropDragActiveRef.current = false;
            updateDraggingState();
          }
          return;
        }

        const eventType = event?.payload?.type;
        if (eventType === 'enter' || eventType === 'over') {
          nativeDropDragActiveRef.current = true;
          updateDraggingState();
          return;
        }

        if (eventType === 'leave') {
          nativeDropDragActiveRef.current = false;
          updateDraggingState();
          return;
        }

        if (eventType === 'drop') {
          nativeDropDragActiveRef.current = false;
          updateDraggingState();

          const handled = await addDroppedPathItems(event.payload.paths);
          if (handled === 0) {
            console.warn('native file drop did not provide usable absolute paths');
          }
        }
      });

      if (disposed) {
        unlistenTauriDrop();
        return;
      }

      const handleNativeDragStart = (event) => {
        if (event.defaultPrevented) return;
        internalDragActiveRef.current = true;
        document.documentElement.setAttribute('data-internal-drag', 'true');
      };

      const handleNativeDragOver = (event) => {
        // Internal drag: always allow drop, never show overlay
        if (internalDragActiveRef.current || document.documentElement.hasAttribute('data-internal-drag')) {
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy';
          }
          return;
        }

        if (!canHandleExternalDrop(event, false)) {
          return;
        }

        event.preventDefault();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'copy';
        }
        touchDomDrag();
      };

      const handleNativeDrop = async (event) => {
        const wasInternalDrag = internalDragActiveRef.current
          || document.documentElement.hasAttribute('data-internal-drag');
        clearDomDragTimer();
        setDomDragActive(false);
        internalDragActiveRef.current = false;
        document.documentElement.removeAttribute('data-internal-drag');

        if (wasInternalDrag || !canHandleExternalDrop(event, false)) {
          return;
        }

        event.preventDefault();
        const textPromise = extractDroppedText(event.dataTransfer);

        try {
          const content = await textPromise;
          await handleDroppedText(content);
        } catch (error) {
          console.error('failed to process dropped content:', error);
        }
      };

      const resetDragFlags = () => {
        internalDragActiveRef.current = false;
        document.documentElement.removeAttribute('data-internal-drag');
        clearDomDragTimer();
        setDomDragActive(false);
      };

      document.addEventListener('dragstart', handleNativeDragStart, false);
      window.addEventListener('dragover', handleNativeDragOver, true);
      window.addEventListener('drop', handleNativeDrop, true);
      window.addEventListener('dragend', resetDragFlags, true);
      window.addEventListener('blur', resetDragFlags);

      const cleanup = () => {
        unlistenTauriDrop();
        document.removeEventListener('dragstart', handleNativeDragStart, false);
        window.removeEventListener('dragover', handleNativeDragOver, true);
        window.removeEventListener('drop', handleNativeDrop, true);
        window.removeEventListener('dragend', resetDragFlags, true);
        window.removeEventListener('blur', resetDragFlags);
        clearDomDragTimer();
      };

      if (cleanupRef.current) {
        cleanupRef.current();
      }
      cleanupRef.current = cleanup;
    };

    setupDropListeners().catch((error) => {
      console.error('failed to initialize drag-drop handlers:', error);
    });

    return () => {
      disposed = true;
      nativeDropDragActiveRef.current = false;
      internalDragActiveRef.current = false;
      document.documentElement.removeAttribute('data-internal-drag');
      clearDomDragTimer();
      domDragActiveRef.current = false;
      setIsDragging(false);
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, []);

  return (
    <>
      {isDragging && (
        <div className="drag-overlay">
          <div className="drag-overlay-content">
            <div className="drag-icon">+</div>
            <div className="drag-text">{t('dragDrop.dropHere')}</div>
          </div>
        </div>
      )}
    </>
  );
}

export default DragDrop;
