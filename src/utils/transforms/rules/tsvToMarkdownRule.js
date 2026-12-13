import { Table } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const escapeMarkdownCell = (cell) => (
  String(cell ?? '')
    .trim()
    .replace(/\|/g, '\\|')
);

/**
 * 诊断并将 TSV 表格数据转换为 Markdown 格式表格
 * @param {string} text
 * @returns {string|null}
 */
export function parseTsvToMarkdown(text) {
  if (typeof text !== 'string') return null;
  if (text.includes('| --- |') || text.includes('|:---|')) return null;

  // Preserve leading/trailing tabs on each line so empty first/last columns are not lost.
  const lines = text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;

  // 必须每一行都含有制表符
  if (lines.some((line) => !line.includes('\t'))) return null;

  const matrix = lines.map((line) => line.split('\t').map(escapeMarkdownCell));
  const minCols = Math.min(...matrix.map((r) => r.length));
  const colCount = Math.max(...matrix.map((r) => r.length));
  if (colCount < 2 || (colCount - minCols) > 1) return null;

  // Reject tab-indented code lines (`\tfoo()\n\tbar()`) where column 0 is empty on every row and only 2 columns exist
  if (colCount === 2 && matrix.every((row) => row[0] === '')) {
    return null;
  }

  const normalizedMatrix = matrix.map((row) => {
    const copy = [...row];
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  const headerRow = `| ${normalizedMatrix[0].join(' | ')} |`;
  const separatorRow = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const bodyRows = normalizedMatrix.slice(1).map((row) => `| ${row.join(' | ')} |`);

  return [headerRow, separatorRow, ...bodyRows].join('\n');
}

export const tsvToMarkdownRule = {
  id: 'tsv_to_markdown_table',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: Table,
  labelKey: 'transforms.tsvToMarkdown',
  titleKey: 'transforms.tsvToMarkdownTitle',
  priority: 58,
  previewable: false,

  match: (text) => {
    return parseTsvToMarkdown(text) !== null;
  },

  apply: (text) => {
    const md = parseTsvToMarkdown(text);
    return md !== null ? md : text;
  },
};
