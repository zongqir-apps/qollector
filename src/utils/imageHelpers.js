import { convertFileSrc } from '@tauri-apps/api/core';

/**
 * 图片路径解析工具函数
 */

const resolveImagePath = (imagePathsStr, keyOrder) => {
  if (!imagePathsStr || typeof imagePathsStr !== 'string') return '';
  const trimmed = imagePathsStr.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return '';
      }
      for (const key of keyOrder) {
        const candidate = parsed[key];
        if (typeof candidate === 'string' && candidate.trim()) {
          return convertFileSrc(candidate.trim());
        }
      }
      return '';
    } catch {
      return '';
    }
  }

  return convertFileSrc(trimmed);
};

export const getImageThumbnail = (imagePathsStr) => (
  resolveImagePath(imagePathsStr, ['thumbnail', 'original', 'raw'])
);

export const getImageOriginal = (imagePathsStr) => (
  resolveImagePath(imagePathsStr, ['original', 'raw', 'thumbnail'])
);
