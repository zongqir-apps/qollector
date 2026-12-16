/**
 * Pure-text line-level and inline word/CJK diff engine for TextCompareModal.
 * Strictly zero external dependencies, bounded complexity for large payloads.
 */

export const MAX_DIFF_CHARS = 50_000;
export const MAX_DIFF_LINES = 2_000;
const MAX_LCS_CELLS = 260_000;
const MAX_INLINE_LINE_LEN = 1_200;
const MAX_INLINE_TOKENS = 360;

/**
 * Pure-text eligibility guard: accepts text/code/link items with non-empty text,
 * strictly excluding images and file lists.
 */
export function isTextComparableItem(item) {
  return Boolean(
    item
    && item.id
    && item.type_ !== 'image'
    && item.type_ !== 'file'
    && typeof item.content === 'string'
    && item.content.length > 0,
  );
}

/**
 * Splits a single line into readable inline tokens:
 * - CJK characters individually (character-precise Chinese diff)
 * - ASCII alphanumeric/underscore identifiers as whole words
 * - Whitespace runs kept intact
 * - Punctuation/symbols individually
 */
export function tokenizeForInlineDiff(line) {
  const str = typeof line === 'string' ? line : '';
  if (!str) return [];
  return str.match(/[\u3400-\u9FFF\uF900-\uFAFF]|[A-Za-z0-9_]+|\s+|./gu) || [];
}

function coalesceSegments(rawSegments) {
  const merged = [];
  for (const seg of rawSegments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      merged.push({ text: seg.text, changed: seg.changed });
    }
  }
  return merged;
}

/**
 * Computes inline highlight segments between two paired lines.
 * @returns {{ leftSegments: Array<{text: string, changed: boolean}>, rightSegments: Array<{text: string, changed: boolean}> }}
 */
export function computeInlineDiff(leftLine, rightLine) {
  const leftStr = typeof leftLine === 'string' ? leftLine : '';
  const rightStr = typeof rightLine === 'string' ? rightLine : '';

  if (leftStr === rightStr) {
    return {
      leftSegments: leftStr ? [{ text: leftStr, changed: false }] : [],
      rightSegments: rightStr ? [{ text: rightStr, changed: false }] : [],
    };
  }

  if (leftStr.length > MAX_INLINE_LINE_LEN || rightStr.length > MAX_INLINE_LINE_LEN) {
    return {
      leftSegments: leftStr ? [{ text: leftStr, changed: true }] : [],
      rightSegments: rightStr ? [{ text: rightStr, changed: true }] : [],
    };
  }

  const leftTokens = tokenizeForInlineDiff(leftStr);
  const rightTokens = tokenizeForInlineDiff(rightStr);

  let prefix = 0;
  const minLen = Math.min(leftTokens.length, rightTokens.length);
  while (prefix < minLen && leftTokens[prefix] === rightTokens[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < leftTokens.length - prefix
    && suffix < rightTokens.length - prefix
    && leftTokens[leftTokens.length - 1 - suffix] === rightTokens[rightTokens.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midLeft = leftTokens.slice(prefix, leftTokens.length - suffix);
  const midRight = rightTokens.slice(prefix, rightTokens.length - suffix);

  const leftRaw = [];
  const rightRaw = [];

  if (prefix > 0) {
    const prefixText = leftTokens.slice(0, prefix).join('');
    leftRaw.push({ text: prefixText, changed: false });
    rightRaw.push({ text: prefixText, changed: false });
  }

  const ops = (midLeft.length === 0 || midRight.length === 0 || midLeft.length > MAX_INLINE_TOKENS || midRight.length > MAX_INLINE_TOKENS)
    ? null
    : computeLcsOps(midLeft, midRight);

  // Suppress noisy "Swiss-cheese" inline highlights when two paired lines are
  // essentially unrelated (< 30% non-whitespace similarity), matching VS Code / GitHub diff UX.
  const countNonWsChars = (tokens) => tokens.reduce((sum, tok) => sum + tok.replace(/\s+/g, '').length, 0);
  const totalNonWs = countNonWsChars(leftTokens) + countNonWsChars(rightTokens);
  let equalNonWs = countNonWsChars(leftTokens.slice(0, prefix)) * 2
    + countNonWsChars(leftTokens.slice(leftTokens.length - suffix)) * 2;
  if (ops) {
    for (const op of ops) {
      if (op.kind === 'equal') {
        equalNonWs += op.value.replace(/\s+/g, '').length * 2;
      }
    }
  }
  if (totalNonWs > 0 && (equalNonWs / totalNonWs) < 0.3) {
    return { leftSegments: null, rightSegments: null };
  }

  if (midLeft.length === 0 || midRight.length === 0) {
    if (midLeft.length > 0) leftRaw.push({ text: midLeft.join(''), changed: true });
    if (midRight.length > 0) rightRaw.push({ text: midRight.join(''), changed: true });
  } else if (!ops) {
    leftRaw.push({ text: midLeft.join(''), changed: true });
    rightRaw.push({ text: midRight.join(''), changed: true });
  } else {
    for (const op of ops) {
      if (op.kind === 'equal') {
        leftRaw.push({ text: op.value, changed: false });
        rightRaw.push({ text: op.value, changed: false });
      } else if (op.kind === 'remove') {
        leftRaw.push({ text: op.value, changed: true });
      } else {
        rightRaw.push({ text: op.value, changed: true });
      }
    }
  }

  if (suffix > 0) {
    const suffixText = leftTokens.slice(leftTokens.length - suffix).join('');
    leftRaw.push({ text: suffixText, changed: false });
    rightRaw.push({ text: suffixText, changed: false });
  }

  return {
    leftSegments: coalesceSegments(leftRaw),
    rightSegments: coalesceSegments(rightRaw),
  };
}

/**
 * Exact LCS DP on two string sequences.
 * Returns array of `{ kind: 'equal' | 'remove' | 'add', value: string }`.
 */
function computeLcsOps(a, b) {
  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const dp = new Uint32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;
    const ai = a[i];
    for (let j = n - 1; j >= 0; j -= 1) {
      if (ai === b[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'equal', value: a[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      ops.push({ kind: 'remove', value: a[i] });
      i += 1;
    } else {
      ops.push({ kind: 'add', value: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ kind: 'remove', value: a[i] });
    i += 1;
  }
  while (j < n) {
    ops.push({ kind: 'add', value: b[j] });
    j += 1;
  }
  return ops;
}

function normalizeAndClampText(rawText) {
  const normalized = String(rawText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let truncated = false;
  let sliced = normalized;
  if (sliced.length > MAX_DIFF_CHARS) {
    sliced = sliced.slice(0, MAX_DIFF_CHARS);
    truncated = true;
  }
  let lines = sliced.length === 0 ? [] : sliced.split('\n');
  if (lines.length > MAX_DIFF_LINES) {
    lines = lines.slice(0, MAX_DIFF_LINES);
    truncated = true;
  }
  return { lines, truncated };
}

/**
 * Computes line-level diff + paired inline highlights + Unified & Split view rows + hunk index.
 */
export function computeTextDiff(rawLeft, rawRight) {
  const leftPrep = normalizeAndClampText(rawLeft);
  const rightPrep = normalizeAndClampText(rawRight);
  const leftLines = leftPrep.lines;
  const rightLines = rightPrep.lines;
  const truncated = leftPrep.truncated || rightPrep.truncated;

  let prefix = 0;
  const minLines = Math.min(leftLines.length, rightLines.length);
  while (prefix < minLines && leftLines[prefix] === rightLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < leftLines.length - prefix
    && suffix < rightLines.length - prefix
    && leftLines[leftLines.length - 1 - suffix] === rightLines[rightLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midLeft = leftLines.slice(prefix, leftLines.length - suffix);
  const midRight = rightLines.slice(prefix, rightLines.length - suffix);

  const rawOps = [];
  for (let idx = 0; idx < prefix; idx += 1) {
    rawOps.push({ kind: 'equal', value: leftLines[idx] });
  }

  if (midLeft.length > 0 || midRight.length > 0) {
    if (midLeft.length === 0) {
      for (const line of midRight) rawOps.push({ kind: 'add', value: line });
    } else if (midRight.length === 0) {
      for (const line of midLeft) rawOps.push({ kind: 'remove', value: line });
    } else if (midLeft.length * midRight.length <= MAX_LCS_CELLS) {
      rawOps.push(...computeLcsOps(midLeft, midRight));
    } else {
      // Bounded fallback for very large completely divergent inputs
      for (const line of midLeft) rawOps.push({ kind: 'remove', value: line });
      for (const line of midRight) rawOps.push({ kind: 'add', value: line });
    }
  }

  for (let idx = leftLines.length - suffix; idx < leftLines.length; idx += 1) {
    rawOps.push({ kind: 'equal', value: leftLines[idx] });
  }

  const unifiedRows = [];
  const splitRows = [];
  const hunks = [];

  let leftNo = 1;
  let rightNo = 1;
  let addedLines = 0;
  let removedLines = 0;

  let cursor = 0;
  while (cursor < rawOps.length) {
    if (rawOps[cursor].kind === 'equal') {
      const text = rawOps[cursor].value;
      unifiedRows.push({
        kind: 'equal',
        leftLineNo: leftNo,
        rightLineNo: rightNo,
        text,
        segments: null,
        hunkIndex: -1,
      });
      splitRows.push({
        kind: 'equal',
        left: { lineNo: leftNo, text, segments: null },
        right: { lineNo: rightNo, text, segments: null },
        hunkIndex: -1,
      });
      leftNo += 1;
      rightNo += 1;
      cursor += 1;
      continue;
    }

    // Collect one contiguous change hunk (removes and adds)
    const hunkIndex = hunks.length;
    const firstUnifiedIndex = unifiedRows.length;
    const firstSplitIndex = splitRows.length;
    const removedBlock = [];
    const addedBlock = [];

    while (cursor < rawOps.length && rawOps[cursor].kind !== 'equal') {
      if (rawOps[cursor].kind === 'remove') {
        removedBlock.push({ lineNo: leftNo, text: rawOps[cursor].value });
        leftNo += 1;
        removedLines += 1;
      } else {
        addedBlock.push({ lineNo: rightNo, text: rawOps[cursor].value });
        rightNo += 1;
        addedLines += 1;
      }
      cursor += 1;
    }

    const pairCount = Math.min(removedBlock.length, addedBlock.length);
    const removedSegments = new Array(removedBlock.length).fill(null);
    const addedSegments = new Array(addedBlock.length).fill(null);

    for (let k = 0; k < pairCount; k += 1) {
      const inline = computeInlineDiff(removedBlock[k].text, addedBlock[k].text);
      removedSegments[k] = inline.leftSegments;
      addedSegments[k] = inline.rightSegments;
    }

    for (let k = 0; k < removedBlock.length; k += 1) {
      unifiedRows.push({
        kind: 'remove',
        leftLineNo: removedBlock[k].lineNo,
        rightLineNo: null,
        text: removedBlock[k].text,
        segments: removedSegments[k],
        hunkIndex,
      });
    }
    for (let k = 0; k < addedBlock.length; k += 1) {
      unifiedRows.push({
        kind: 'add',
        leftLineNo: null,
        rightLineNo: addedBlock[k].lineNo,
        text: addedBlock[k].text,
        segments: addedSegments[k],
        hunkIndex,
      });
    }

    const maxBlock = Math.max(removedBlock.length, addedBlock.length);
    for (let k = 0; k < maxBlock; k += 1) {
      const leftEntry = k < removedBlock.length
        ? { lineNo: removedBlock[k].lineNo, text: removedBlock[k].text, segments: removedSegments[k] }
        : null;
      const rightEntry = k < addedBlock.length
        ? { lineNo: addedBlock[k].lineNo, text: addedBlock[k].text, segments: addedSegments[k] }
        : null;
      splitRows.push({
        kind: 'change',
        left: leftEntry,
        right: rightEntry,
        hunkIndex,
      });
    }

    hunks.push({
      index: hunkIndex,
      removed: removedBlock.length,
      added: addedBlock.length,
      firstUnifiedIndex,
      firstSplitIndex,
    });
  }

  return {
    hasDiff: hunks.length > 0,
    addedLines,
    removedLines,
    hunkCount: hunks.length,
    truncated,
    leftLineCount: leftLines.length,
    rightLineCount: rightLines.length,
    hunks,
    unifiedRows,
    splitRows,
  };
}

/**
 * Filters unified or split diff rows to keep only changed hunks plus `contextLines`
 * of surrounding equal lines, collapsing skipped equal stretches into fold markers.
 */
export function filterRowsForDiffOnly(rows, contextLines = 2) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const keep = new Uint8Array(rows.length);
  let hasAnyChange = false;

  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].kind !== 'equal') {
      hasAnyChange = true;
      const start = Math.max(0, i - contextLines);
      const end = Math.min(rows.length - 1, i + contextLines);
      for (let j = start; j <= end; j += 1) {
        keep[j] = 1;
      }
    }
  }

  if (!hasAnyChange) return rows;

  const result = [];
  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      result.push(rows[i]);
      i += 1;
    } else {
      const foldStart = i;
      while (i < rows.length && !keep[i]) {
        i += 1;
      }
      result.push({
        kind: 'fold',
        hiddenCount: i - foldStart,
        id: `fold-${foldStart}-${i}`,
      });
    }
  }
  return result;
}
