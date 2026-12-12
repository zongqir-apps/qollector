import { ExternalLink } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const PERCENT_ENCODED_RE = /%[0-9a-fA-F]{2}/;
const PERCENT_RUN_RE = /(?:%[0-9a-fA-F]{2})+/g;

const decodeUrlPartially = (text) => (
  text.replace(PERCENT_RUN_RE, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run.replace(/%[0-9a-fA-F]{2}/g, (byte) => {
        try {
          return decodeURIComponent(byte);
        } catch {
          return byte;
        }
      });
    }
  })
);

export const urlRule = {
  id: 'url_decode',
  category: TRANSFORM_CATEGORIES.DECODE,
  icon: ExternalLink,
  labelKey: 'transforms.urlDecode',
  titleKey: 'transforms.urlDecodeTitle',
  priority: 50,
  previewable: true,

  match: (text) => {
    if (typeof text !== 'string' || text.length === 0) return false;
    if (!PERCENT_ENCODED_RE.test(text)) return false;
    try {
      const decoded = decodeURIComponent(text);
      return decoded !== text;
    } catch {
      // 若全局 decodeURIComponent 因单点孤立 % 失败，按连续多字节 UTF-8 序列局部解码
      return decodeUrlPartially(text) !== text;
    }
  },

  apply: (text) => {
    if (typeof text !== 'string') return '';
    try {
      return decodeURIComponent(text);
    } catch {
      return decodeUrlPartially(text);
    }
  },
};
