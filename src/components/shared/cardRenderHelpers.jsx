import { memo } from 'react';
import {
  Clock3,
  Code,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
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

const IMAGE_FILE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'heic', 'avif', 'tiff',
]);
const AUDIO_FILE_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'wma', 'opus']);
const VIDEO_FILE_EXTS = new Set(['mp4', 'webm', 'mkv', 'avi', 'mov', 'm4v', 'flv', 'wmv']);
const ARCHIVE_FILE_EXTS = new Set([
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'dmg', 'iso',
]);
const SHEET_FILE_EXTS = new Set(['csv', 'tsv', 'xls', 'xlsx', 'numbers', 'ods']);
const JSON_FILE_EXTS = new Set(['json', 'jsonc']);
const CODE_FILE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'py', 'rs', 'go', 'java', 'kt',
  'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'swift', 'sh', 'zsh', 'bash',
  'bat', 'ps1', 'html', 'css', 'scss', 'sql', 'xml', 'yaml', 'yml', 'toml',
  'ini', 'conf', 'cfg', 'env',
]);
const TEXT_DOC_EXTS = new Set([
  'txt', 'md', 'markdown', 'log', 'pdf', 'doc', 'docx', 'rtf', 'ppt', 'pptx', 'epub',
]);

/** @param {any} props */
function FileTypeIconImpl({
  extension = '',
  isDirectory = false,
  size = 14,
  className = '',
}) {
  if (isDirectory) {
    return <Folder size={size} className={`${className} file-icon-folder`.trim()} />;
  }
  const ext = String(extension || '').trim().toLowerCase();
  if (IMAGE_FILE_EXTS.has(ext)) return <FileImage size={size} className={className} />;
  if (AUDIO_FILE_EXTS.has(ext)) return <FileAudio size={size} className={className} />;
  if (VIDEO_FILE_EXTS.has(ext)) return <FileVideo size={size} className={className} />;
  if (ARCHIVE_FILE_EXTS.has(ext)) return <FileArchive size={size} className={className} />;
  if (SHEET_FILE_EXTS.has(ext)) return <FileSpreadsheet size={size} className={className} />;
  if (JSON_FILE_EXTS.has(ext)) return <FileJson size={size} className={className} />;
  if (CODE_FILE_EXTS.has(ext)) return <FileCode size={size} className={className} />;
  if (TEXT_DOC_EXTS.has(ext)) return <FileText size={size} className={className} />;
  return <File size={size} className={className} />;
}

export const FileTypeIcon = memo(FileTypeIconImpl);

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
