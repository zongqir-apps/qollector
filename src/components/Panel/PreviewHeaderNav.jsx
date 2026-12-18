import { memo } from 'react';
import { ArrowLeft, ClipboardPaste, Copy, Star, Maximize2, Trash2 } from 'lucide-react';
import { formatDate } from '../../utils/formatters';
import { getTags, hasReservedTagPrefix, getSourceApp, buildSourceTag } from '../../utils/tagHelpers';
import { getImageOriginal } from '../../utils/imageHelpers';
import ItemTags from '../ItemCard/ItemTags';

function PreviewHeaderNav({
  t,
  language,
  item,
  itemTypeLabel,
  isCopied,
  shouldShowSaveImageButton,
  showDeleteConfirm,
  editingNoteId,
  cancelNoteEdit,
  backFromPreview,
  autoPasteOnDoubleClick = false,
  onCopy,
  onToggleFavorite,
  onOpenLightbox,
  onDeleteClick,
  selectedTags,
  onTagClick,
  addingTagItemId,
  newTagInput,
  onNewTagInputChange,
  onTagInputKeyDown,
  onStartAddTag,
  onCancelAddTag,
  onAddTagToItem,
  filteredUserTags,
}) {
  const favoriteLabel = item.is_favorite ? t('item.unfavorite') : t('item.favorite');
  const deleteLabel = showDeleteConfirm ? t('item.confirmDelete') : t('item.delete');
  const isAddingTag = addingTagItemId === item.id;
  const hasVisibleTags = getTags(item.tags).some((tag) => (
    !hasReservedTagPrefix(tag) || tag.toLowerCase().startsWith('ai:')
  )) || Boolean(buildSourceTag(getSourceApp(item.metadata), t));
  const isTagsEmpty = !isAddingTag && !hasVisibleTags;

  return (
    <>
      <div className="preview-nav">
        <div className="preview-nav-main">
          <button
            type="button"
            className="preview-back-btn"
            onClick={() => {
              if (editingNoteId) {
                cancelNoteEdit();
              }
              backFromPreview();
            }}
            title={t('common.back', '返回')}
            aria-label={t('common.back', '返回')}
          >
            <ArrowLeft size={16} />
          </button>
          <div className="preview-nav-context">
            <span className="preview-nav-type">{itemTypeLabel}</span>
            <span className="preview-nav-divider">|</span>
            <span className="preview-nav-source">{getSourceApp(item.metadata)}</span>
            <span className="preview-nav-divider">|</span>
            <span className="preview-nav-updated">{formatDate(item.updated_at, language)}</span>
          </div>
        </div>
        <div className="preview-nav-actions">
          <button
            type="button"
            className={`preview-action-btn copy-btn ${isCopied ? 'copied' : ''}`}
            onClick={onCopy}
            title={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
            aria-label={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
          >
            {autoPasteOnDoubleClick ? <ClipboardPaste size={16} /> : <Copy size={16} />}
          </button>
          <button
            type="button"
            className={`preview-action-btn favorite-btn ${item.is_favorite ? 'active' : ''}`}
            onClick={() => onToggleFavorite(item)}
            title={favoriteLabel}
            aria-label={favoriteLabel}
            aria-pressed={Boolean(item.is_favorite)}
          >
            <Star size={16} fill={item.is_favorite ? 'currentColor' : 'none'} />
          </button>
          {shouldShowSaveImageButton && (
            <button
              type="button"
              className="preview-action-btn image-only-btn"
              onClick={() => onOpenLightbox(getImageOriginal(item.image_paths))}
              title={t('item.imageOnlyView')}
              aria-label={t('item.imageOnlyView')}
            >
              <Maximize2 size={16} />
            </button>
          )}
          <span className="preview-nav-action-divider" aria-hidden="true" />
          <button
            type="button"
            className={`preview-action-btn delete-btn ${showDeleteConfirm ? 'confirm' : ''}`}
            onClick={onDeleteClick}
            title={deleteLabel}
            aria-label={deleteLabel}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      <div className={`preview-tags-section ${isTagsEmpty ? 'is-empty' : ''}`}>
        <ItemTags
          item={item}
          selectedTags={selectedTags}
          onTagClick={onTagClick}
          addingTagItemId={addingTagItemId}
          newTagInput={newTagInput}
          onNewTagInputChange={onNewTagInputChange}
          onTagInputKeyDown={onTagInputKeyDown}
          onStartAddTag={onStartAddTag}
          onCancelAddTag={onCancelAddTag}
          onAddTagToItem={onAddTagToItem}
          filteredUserTags={filteredUserTags}
          hideTypeTag
          singleRow
        />
      </div>
    </>
  );
}

export default memo(PreviewHeaderNav);
