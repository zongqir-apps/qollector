import { ListOrdered } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const LINE_NO_REGEX = /^(\s*)(\d+)([\s.:|])(\s*)(.*)$/;
const CODE_SYNTAX_HINT_RE = /[{}();=<>[\]]|\b(?:def|function|const|let|var|return|import|export|class|if|for|while|fn|pub|struct|impl)\b/;

/**
 * 诊断并剥离多行文本中的代码行号前缀（保留代码相对缩进，不误伤普通编号列表）
 * @param {string} text
 * @returns {string|null}
 */
export function stripLineNumbers(text) {
  if (typeof text !== 'string') return null;
  const lineSep = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return null;

  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length < 2) return null;

  let matchCount = 0;
  let dotSeparatorCount = 0;
  let codeLikeCount = 0;
  /** @type {number | null} */
  let lastNum = null;
  let isSequential = true;
  let minPostSpaces = Infinity;

  for (const line of nonEmptyLines) {
    const m = line.match(LINE_NO_REGEX);
    if (m) {
      matchCount++;
      const currentNum = parseInt(m[2], 10);
      if (lastNum !== null && currentNum !== lastNum + 1) {
        isSequential = false;
      }
      lastNum = currentNum;
      if (m[3] === '.') dotSeparatorCount++;
      if (CODE_SYNTAX_HINT_RE.test(m[5])) codeLikeCount++;
      if (m[5].length > 0 && m[4].length < minPostSpaces) {
        minPostSpaces = m[4].length;
      }
    }
  }

  if (!(matchCount / nonEmptyLines.length >= 0.75 && isSequential && matchCount >= 2)) {
    return null;
  }

  // Exclude Markdown / prose numbered lists (`1. Buy milk\n2. Walk dog`) unless content looks like code
  if (dotSeparatorCount === matchCount && codeLikeCount === 0) {
    return null;
  }

  const gutterSpaces = Number.isFinite(minPostSpaces) ? minPostSpaces : 0;
  const cleanedLines = lines.map((line) => {
    const m = line.match(LINE_NO_REGEX);
    if (!m) return line;
    const preservedIndent = m[4].length > gutterSpaces ? m[4].slice(gutterSpaces) : '';
    return `${preservedIndent}${m[5]}`;
  });
  return cleanedLines.join(lineSep);
}

export const lineNumberRule = {
  id: 'line_numbers_strip',
  category: TRANSFORM_CATEGORIES.CLEAN,
  icon: ListOrdered,
  labelKey: 'transforms.stripLineNumbers',
  titleKey: 'transforms.stripLineNumbersTitle',
  priority: 25,
  previewable: false,

  match: (text) => {
    return stripLineNumbers(text) !== null;
  },

  apply: (text) => {
    const cleaned = stripLineNumbers(text);
    return cleaned !== null ? cleaned : text;
  },
};
