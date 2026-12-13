import { lazy, memo } from 'react';
import {
  Clock3,
  Code,
  FileText,
  Image,
  Languages,
  Link,
  Terminal,
  Type,
} from 'lucide-react';
import { getFileName } from '../../utils/formatters';
import {
  CARD_BACKGROUND_DEFAULT_ID,
  CARD_BACKGROUND_PRESETS,
} from '../../utils/cardBackgrounds';

export const FileIconLazy = lazy(() =>
  import('react-file-icon').then((module) => ({
    default: ({ extension, ...props }) => {
      const { FileIcon, defaultStyles } = module;
      return <FileIcon extension={extension} {...(defaultStyles[extension] || {})} {...props} />;
    },
  }))
);

export const getFileExtension = (filename) => {
  const parts = String(filename || '').split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
};

export const isFolderPath = (path) => {
  const raw = String(path || '');
  if (!raw) return false;
  if (raw.endsWith('/') || raw.endsWith('\\')) return true;
  const name = raw.split(/[/\\]/).pop() || '';
  return !name.includes('.');
};

export const looksLikeFileLine = (line) => {
  const raw = String(line || '').trim();
  if (!raw) return false;
  const normalized = raw.replace(/^file:\/\//i, '');
  const name = getFileName(normalized);
  if (!name) return false;
  if (normalized.includes('\\') || normalized.includes('/')) return true;
  return /\.[a-z0-9]{1,8}$/i.test(name);
};

export const stopActionPointerDown = (event) => {
  event.stopPropagation();
};

export const stopActionClick = (event) => {
  event.preventDefault();
  event.stopPropagation();
};

export const preventActionDrag = (event) => {
  event.preventDefault();
  event.stopPropagation();
};

/** @param {any} props */
function CardTypeIconImpl({
  type,
  hasCodeLanguage,
  isCurl,
  isDateTime,
  hasTranslation,
  size = 11,
}) {
  if (isCurl) return <Terminal size={size} />;
  if (hasCodeLanguage) return <Code size={size} />;
  if (isDateTime && (type === 'text' || !type)) return <Clock3 size={size} />;
  if (hasTranslation && (type === 'text' || !type)) return <Languages size={size} />;
  switch (type) {
    case 'image': return <Image size={size} />;
    case 'file': return <FileText size={size} />;
    case 'link': return <Link size={size} />;
    default: return <Type size={size} />;
  }
}

export const CardTypeIcon = memo(CardTypeIconImpl);

/** @param {any} props */
function CardTranslatedBadgeImpl({
  label,
  sourceLang,
  targetLang,
}) {
  return (
    <div className="card-translated-badge">
      <Languages size={10} />
      <span>{label} ({sourceLang} ➔ {targetLang})</span>
    </div>
  );
}

export const CardTranslatedBadge = memo(CardTranslatedBadgeImpl);

/** @param {any} props */
function CardTruncationBannerImpl({
  sizeKb,
  isExpanded,
  tipText,
  expandLabel,
  collapseLabel,
  onToggleExpand,
}) {
  return (
    <div className="compact-card-truncated-banner">
      <span className="compact-card-truncated-tip">{tipText}</span>
      <button
        type="button"
        className="compact-card-expand-btn"
        draggable={false}
        data-longpress-ignore="true"
        onPointerDown={stopActionPointerDown}
        onMouseDown={stopActionPointerDown}
        onDragStart={preventActionDrag}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggleExpand?.(sizeKb);
        }}
      >
        {isExpanded ? collapseLabel : expandLabel}
      </button>
    </div>
  );
}

export const CardTruncationBanner = memo(CardTruncationBannerImpl);

/** @param {any} props */
function CardColorPickerImpl({
  activeBackgroundId,
  onSelect,
  t,
}) {
  return (
    <div
      className="compact-card-color-picker"
      data-longpress-ignore="true"
      onPointerDown={stopActionPointerDown}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragStart={preventActionDrag}
      onClick={(event) => event.stopPropagation()}
    >
      {CARD_BACKGROUND_PRESETS.map((preset) => {
        const isActive = preset.id === activeBackgroundId;
        const isDefault = preset.id === CARD_BACKGROUND_DEFAULT_ID;
        return (
          <button
            key={preset.id}
            type="button"
            className={`compact-card-color-dot ${isActive ? 'active' : ''} ${isDefault ? 'default' : ''}`}
            style={!isDefault ? { '--card-color-dot': preset.dot } : undefined}
            title={t(preset.labelKey)}
            aria-label={t(preset.labelKey)}
            draggable={false}
            data-longpress-ignore="true"
            onPointerDown={stopActionPointerDown}
            onMouseDown={stopActionPointerDown}
            onDragStart={preventActionDrag}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSelect?.(preset.id);
            }}
          >
            {isDefault && <span className="compact-card-color-dot-reset"></span>}
          </button>
        );
      })}
    </div>
  );
}

export const CardColorPicker = memo(CardColorPickerImpl);
