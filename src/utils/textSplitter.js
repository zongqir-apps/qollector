/**
 * 长文本/代码智能自然断行分卷算法
 * 专用于突破跳板机/VDI/堡垒机单次剪贴板字符限制（如 4096 字符）
 */

export const DEFAULT_CHUNK_THRESHOLD = 3500;

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;

const adjustSafeBoundary = (text, start, candidateEnd) => {
  let end = candidateEnd;
  if (end <= start + 1 || end >= text.length) return end;
  // Never bisect CRLF (\r\n)
  if (text.charCodeAt(end - 1) === 13 && text.charCodeAt(end) === 10) {
    end -= 1;
  }
  // Never bisect UTF-16 surrogate pair
  if (
    end > start + 1
    && isHighSurrogate(text.charCodeAt(end - 1))
    && isLowSurrogate(text.charCodeAt(end))
  ) {
    end -= 1;
  }
  return end > start ? end : candidateEnd;
};

const computeChunkEndLine = (startLine, content, newlineCount) => {
  if (newlineCount === 0) return startLine;
  // A chunk ending with '\n' finishes on the line terminated by that newline;
  // the next chunk begins on startLine + newlineCount.
  return content.endsWith('\n')
    ? Math.max(startLine, startLine + newlineCount - 1)
    : startLine + newlineCount;
};

/**
 * 将长文本智能切分为自然语义分卷
 * @param {string} text - 待切分长文本
 * @param {number} maxChunkSize - 单卷最大字符数（默认 3500）
 * @returns {Array<{index: number, total: number, content: string, charCount: number, startLine: number, endLine: number, preview: string}>}
 */
export function splitTextIntoChunks(text, maxChunkSize = DEFAULT_CHUNK_THRESHOLD) {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }

  const limit = Math.max(200, Number(maxChunkSize) || DEFAULT_CHUNK_THRESHOLD);
  if (text.length <= limit) {
    const newlineCount = (text.match(/\n/g) || []).length;
    return [{
      index: 1,
      total: 1,
      content: text,
      charCount: text.length,
      startLine: 1,
      endLine: computeChunkEndLine(1, text, newlineCount),
      preview: text.slice(0, 80).replace(/[\r\n]+/g, ' ').trim(),
    }];
  }

  const chunks = [];
  let currentStart = 0;
  let currentLineNumber = 1;

  while (currentStart < text.length) {
    const remainingLength = text.length - currentStart;
    if (remainingLength <= limit) {
      const slice = text.slice(currentStart);
      const linesInSlice = (slice.match(/\n/g) || []).length;
      chunks.push({
        index: chunks.length + 1,
        total: 0,
        content: slice,
        charCount: slice.length,
        startLine: currentLineNumber,
        endLine: computeChunkEndLine(currentLineNumber, slice, linesInSlice),
        preview: slice.slice(0, 80).replace(/[\r\n]+/g, ' ').trim(),
      });
      break;
    }

    // 寻找最佳断点（从 currentStart + limit 往前搜索）
    const idealEnd = currentStart + limit;
    let breakPoint = -1;

    // 1. 优先寻找自然换行符 \n（回溯最多 800 字符），保证 breakPoint <= idealEnd
    const searchBackWindow = Math.min(800, limit - 100);
    const lineSearchStart = Math.max(currentStart, idealEnd - searchBackWindow);
    const lastNewline = text.lastIndexOf('\n', idealEnd - 1);
    if (lastNewline >= lineSearchStart) {
      // 在换行符之后断开，包含换行符本身
      breakPoint = lastNewline + 1;
    }

    // 2. 次级寻找句子标点或代码分号/逗号（回溯上限为 min(400, limit/2) 避免切出极短碎片）
    if (breakPoint === -1) {
      const punctWindow = Math.min(400, Math.floor(limit / 2));
      const punctSearchStart = Math.max(currentStart, idealEnd - punctWindow);
      for (let i = idealEnd - 1; i >= punctSearchStart; i--) {
        const char = text[i];
        if (char === ';' || char === '；' || char === '。' || char === '.' || char === ',' || char === '，' || char === ' ') {
          breakPoint = i + 1;
          break;
        }
      }
    }

    // 3. 兜底：如果完全没有标点，硬切在 idealEnd（避开 CRLF 与 UTF-16 代理对）
    if (breakPoint === -1 || breakPoint <= currentStart) {
      breakPoint = adjustSafeBoundary(text, currentStart, idealEnd);
    }

    const chunkContent = text.slice(currentStart, breakPoint);
    const linesInChunk = (chunkContent.match(/\n/g) || []).length;
    chunks.push({
      index: chunks.length + 1,
      total: 0,
      content: chunkContent,
      charCount: chunkContent.length,
      startLine: currentLineNumber,
      endLine: computeChunkEndLine(currentLineNumber, chunkContent, linesInChunk),
      preview: chunkContent.slice(0, 80).replace(/[\r\n]+/g, ' ').trim(),
    });

    currentStart = breakPoint;
    currentLineNumber += linesInChunk;
  }

  // 补齐 total 字段
  const total = chunks.length;
  for (const chunk of chunks) {
    chunk.total = total;
  }

  return chunks;
}
