import { convertFileSrc } from '@tauri-apps/api/core';

/**
 * 图片路径解析工具函数
 */

export const getImageThumbnail = (imagePathsStr) => {
  if (!imagePathsStr || typeof imagePathsStr !== 'string') return '';
  const trimmed = imagePathsStr.trim();
  if (!trimmed) return '';
  try {
    const paths = JSON.parse(trimmed);
    const thumbnailPath = paths?.thumbnail || paths?.original || paths?.raw;
    if (!thumbnailPath || typeof thumbnailPath !== 'string' || !thumbnailPath.trim()) {
      return '';
    }
    return convertFileSrc(thumbnailPath);
  } catch (e) {
    console.error('Error parsing image paths:', e);
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return '';
    }
    return convertFileSrc(trimmed);
  }
};

export const getImageOriginal = (imagePathsStr) => {
  if (!imagePathsStr || typeof imagePathsStr !== 'string') return '';
  const trimmed = imagePathsStr.trim();
  if (!trimmed) return '';
  try {
    const paths = JSON.parse(trimmed);
    const originalPath = paths?.original || paths?.raw || paths?.thumbnail;
    if (!originalPath || typeof originalPath !== 'string' || !originalPath.trim()) {
      return '';
    }
    return convertFileSrc(originalPath);
  } catch (e) {
    console.error('Error parsing image paths:', e);
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return '';
    }
    return convertFileSrc(trimmed);
  }
};
