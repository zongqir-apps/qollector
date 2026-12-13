import { useMemo } from 'react';
import {
  formatHistoryCardTime,
  getContentPreview,
  getFileList,
  getLinkPreviewTitle,
  getRenderTruncatedContent,
  isContentOverRenderThreshold,
  isDateTimeCandidate,
  parseUrl,
} from '../../utils/formatters';
import { isCurlCommand, parseCurl } from '../../utils/curlParser';
import { getSourceApp, getTags, hasReservedTagPrefix } from '../../utils/tagHelpers';
import {
  CARD_BACKGROUND_DEFAULT_ID,
  getCardBackgroundIdFromMetadata,
  getCardBackgroundPreset,
} from '../../utils/cardBackgrounds';
import { getTranslationFromMetadata } from '../../utils/translationHelpers';
import { looksLikeFileLine } from './cardRenderHelpers';

/**
 * Shared memoized view-model derivation for CompactCard (History) and CollectionCard.
 */
function useCardViewModel({
  item,
  language,
  timeTick,
  justNowLabel,
  isContentExpanded = false,
  showTranslation = false,
  includeLegacyExplorerFiles = false,
  fallbackToOcrText = false,
}) {
  const effectiveTimestamp = item?.updated_at || item?.created_at || 0;
  const timeLabel = formatHistoryCardTime(
    effectiveTimestamp,
    language,
    timeTick,
    justNowLabel,
  );

  const translation = useMemo(() => getTranslationFromMetadata(item?.metadata), [item?.metadata]);
  const sourceApp = useMemo(() => getSourceApp(item?.metadata), [item?.metadata]);
  const userTags = useMemo(
    () => getTags(item?.tags).filter((tag) => !hasReservedTagPrefix(tag)),
    [item?.tags],
  );
  const cardBackground = useMemo(
    () => getCardBackgroundPreset(getCardBackgroundIdFromMetadata(item?.metadata)),
    [item?.metadata],
  );
  const hasCustomCardBackground = cardBackground.id !== CARD_BACKGROUND_DEFAULT_ID;

  const itemType = item?.type_;
  const itemContent = item?.content;
  const itemOcrText = item?.ocr_text;

  const isCurl = useMemo(() => (
    itemType === 'text' && Boolean(itemContent) && isCurlCommand(itemContent)
  ), [itemType, itemContent]);

  const parsedCurl = useMemo(
    () => (isCurl && itemContent ? parseCurl(itemContent) : null),
    [isCurl, itemContent],
  );

  const isDateTime = useMemo(() => (
    itemType === 'text' && Boolean(itemContent) && isDateTimeCandidate(itemContent)
  ), [itemType, itemContent]);

  const parsedLink = useMemo(() => {
    if (item?.type_ !== 'link') return null;
    const parsed = parseUrl(item.content || '');
    if (!parsed) return null;
    const title = getLinkPreviewTitle(item);
    let decodedPath = parsed.path;
    try {
      decodedPath = parsed.path ? decodeURIComponent(parsed.path) : '';
    } catch {
      decodedPath = parsed.path;
    }
    return { ...parsed, title, decodedPath };
  }, [item]);

  const renderableFiles = useMemo(() => {
    if (itemType === 'file') {
      return getFileList(itemContent || '');
    }
    if (!includeLegacyExplorerFiles || itemType !== 'text') return [];
    const source = String(sourceApp || '').toLowerCase();
    const likelyFileSource = source.includes('windows')
      || source.includes('explorer')
      || source.includes('finder')
      || source.includes('file manager')
      || source.includes('文件资源管理器');
    if (!likelyFileSource) return [];

    const lines = getFileList(itemContent || '');
    if (lines.length === 0) return [];
    const fileLikeCount = lines.reduce((count, line) => (
      count + (looksLikeFileLine(line) ? 1 : 0)
    ), 0);
    if (fileLikeCount === 0) return [];
    if (lines.length === 1 && fileLikeCount !== 1) return [];
    if (lines.length > 1 && fileLikeCount < Math.ceil(lines.length / 2)) return [];
    return lines;
  }, [includeLegacyExplorerFiles, itemType, itemContent, sourceApp]);

  const rawContent = fallbackToOcrText
    ? (itemContent || itemOcrText || '')
    : (itemContent || '');
  const isTooLong = isContentOverRenderThreshold(rawContent);
  const contentToDisplay = useMemo(() => (
    (!isTooLong || isContentExpanded)
      ? rawContent
      : getRenderTruncatedContent(rawContent)
  ), [rawContent, isTooLong, isContentExpanded]);
  const contentPreview = useMemo(() => (
    isContentExpanded
      ? getContentPreview(contentToDisplay, 20000)
      : getContentPreview(contentToDisplay)
  ), [contentToDisplay, isContentExpanded]);
  const translatedPreview = useMemo(
    () => (showTranslation && translation?.text ? getContentPreview(translation.text) : ''),
    [showTranslation, translation],
  );
  const imageOcrPreview = useMemo(
    () => (itemType === 'image' && itemOcrText ? getContentPreview(itemOcrText, 140) : ''),
    [itemType, itemOcrText],
  );
  const userNote = typeof item?.user_note === 'string' ? item.user_note.trim() : '';

  return {
    effectiveTimestamp,
    timeLabel,
    translation,
    sourceApp,
    userTags,
    cardBackground,
    hasCustomCardBackground,
    isCurl,
    parsedCurl,
    isDateTime,
    parsedLink,
    renderableFiles,
    rawContent,
    isTooLong,
    contentToDisplay,
    contentPreview,
    translatedPreview,
    imageOcrPreview,
    userNote,
  };
}

export default useCardViewModel;
