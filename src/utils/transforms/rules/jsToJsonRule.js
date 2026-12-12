import { Braces } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const singleQuotedToJsonString = (rawInner) => {
  let out = '"';
  for (let i = 0; i < rawInner.length; i += 1) {
    const ch = rawInner[i];
    if (ch === '\\' && i + 1 < rawInner.length) {
      const next = rawInner[i + 1];
      if (next === '\'') {
        out += '\'';
      } else {
        out += `\\${next}`;
      }
      i += 1;
    } else if (ch === '"') {
      out += '\\"';
    } else {
      out += ch;
    }
  }
  out += '"';
  return out;
};

// Tokenize string literals first so bare-key quoting and trailing-comma removal
// never mutate characters inside double- or single-quoted string values.
const JS_OBJECT_TOKEN_RE = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|([a-zA-Z_$][a-zA-Z0-9_$]*)(\s*:)|,(\s*[}\]])/g;

/**
 * 诊断并将宽松 JS 对象字面量转为标准 JSON 字符串
 * @param {string} text
 * @returns {string|null}
 */
export function convertJsObjectToJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
    return null;
  }

  // 若本身已是合法标准 JSON 则不重复匹配
  try {
    JSON.parse(trimmed);
    return null;
  } catch {
    // 继续尝试宽容转换
  }

  try {
    const normalized = trimmed.replace(
      JS_OBJECT_TOKEN_RE,
      (match, bareKey, colonSuffix, trailingClose) => {
        if (match.startsWith('"')) {
          return match;
        }
        if (match.startsWith('\'')) {
          return singleQuotedToJsonString(match.slice(1, -1));
        }
        if (bareKey) {
          return `"${bareKey}"${colonSuffix}`;
        }
        if (trailingClose !== undefined) {
          return trailingClose;
        }
        return match;
      },
    );

    const parsed = JSON.parse(normalized);
    if (typeof parsed === 'object' && parsed !== null) {
      return JSON.stringify(parsed, null, 2);
    }
    return null;
  } catch {
    return null;
  }
}

export const jsToJsonRule = {
  id: 'js_object_to_json',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: Braces,
  labelKey: 'transforms.jsToJson',
  titleKey: 'transforms.jsToJsonTitle',
  priority: 59,
  previewable: false,

  match: (text) => {
    return convertJsObjectToJson(text) !== null;
  },

  apply: (text) => {
    const jsonStr = convertJsObjectToJson(text);
    return jsonStr !== null ? jsonStr : text;
  },
};
