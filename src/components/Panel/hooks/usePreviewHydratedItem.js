import { useCallback, useMemo } from 'react';
import useAppStore from '../../../store/useAppStore';

/**
 * Resolves the active preview item by preferring hydrated full content/OCR
 * while still reflecting fast-changing store flags (favorite, note, tags, edits).
 */
export function usePreviewHydratedItem() {
  const previewItem = useAppStore((s) => s.previewItem);
  const previewItemId = previewItem?.id ?? null;

  const livePreviewItem = useAppStore(
    useCallback(
      (state) => {
        if (!previewItemId) return null;
        return state.itemsById?.get(previewItemId) || null;
      },
      [previewItemId],
    ),
  );

  return useMemo(() => {
    if (!previewItemId) return null;
    const latest = livePreviewItem;
    if (!latest) return previewItem;

    const latestUpdatedAt = Number(latest.updated_at || 0);
    const previewUpdatedAt = Number(previewItem?.updated_at || 0);
    const latestIsNewer = latestUpdatedAt > previewUpdatedAt;
    const latestHasFullContent = !latest.content_truncated && latest.content != null;
    const latestHasFullOcr = !latest.ocr_truncated && latest.ocr_text != null;

    const hasHydratedContent = Boolean(
      previewItem
      && !previewItem.content_truncated
      && previewItem.content != null
      && !(latestIsNewer && latestHasFullContent),
    );
    const hasHydratedOcr = Boolean(
      previewItem
      && !previewItem.ocr_truncated
      && previewItem.ocr_text != null
      && !(latestIsNewer && latestHasFullOcr),
    );

    return {
      ...latest,
      content: hasHydratedContent ? previewItem.content : (latest.content ?? previewItem?.content),
      original_content: (latestIsNewer && latest.original_content != null)
        ? latest.original_content
        : (previewItem?.original_content ?? latest.original_content),
      ocr_text: hasHydratedOcr ? previewItem.ocr_text : (latest.ocr_text ?? previewItem?.ocr_text),
      content_truncated: hasHydratedContent
        ? false
        : (latestHasFullContent ? false : Boolean(previewItem?.content_truncated ?? latest.content_truncated)),
      ocr_truncated: hasHydratedOcr
        ? false
        : (latestHasFullOcr ? false : Boolean(previewItem?.ocr_truncated ?? latest.ocr_truncated)),
    };
  }, [livePreviewItem, previewItem, previewItemId]);
}

export default usePreviewHydratedItem;
