import { Code2 } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const ESCAPE_PATTERN = /(\\"|\\n|\\r|\\t|\\\\|\\\/)/;
const RAW_WINDOWS_PATH_RE = /^(?:[a-zA-Z]:\\|\\\\[^\\/\s]+\\)[^"\r\n]*$/;
const SINGLE_PASS_ESCAPE_MAP = {
  '"': '"',
  n: '\n',
  r: '\r',
  t: '\t',
  '/': '/',
  '\\': '\\',
};

/**
 * 诊断并安全反转义字符串内容
 * @param {string} text
 * @returns {string|null}
 */
export function safeUnescape(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length < 6) return null;

  // 排除未转义的原生 Windows 路径（例如 C:\new_folder\test.txt），防止 \n/\t 被误转成换行/制表符；
  // 若路径含双反斜杠（如 C:\\new\\test），仍允许按预期去双斜杠。
  if (RAW_WINDOWS_PATH_RE.test(trimmed) && !trimmed.includes('\\\\') && !trimmed.includes('\\"')) {
    return null;
  }

  // 必须包含反斜杠转义序列
  if (!ESCAPE_PATTERN.test(trimmed)) return null;

  try {
    let unescaped = trimmed;
    let parsedByJson = false;
    // 若整体被双引号包裹，优先尝试按 JSON 字符串反序列化
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed === 'string') {
          unescaped = parsed;
          parsedByJson = true;
        }
      } catch {
        // 容错继续
      }
    }

    // 仅在未被 JSON.parse 一次解码时执行单遍反转义，避免 \\n 被二次破坏为换行
    if (!parsedByJson && ESCAPE_PATTERN.test(unescaped)) {
      unescaped = unescaped.replace(/\\(["nrt/\\])/g, (_, ch) => SINGLE_PASS_ESCAPE_MAP[ch]);
    }

    // 去转义后若可解析为有效 JSON 结构，顺带输出格式化 JSON
    try {
      const jsonParsed = JSON.parse(unescaped);
      if (typeof jsonParsed === 'object' && jsonParsed !== null) {
        return JSON.stringify(jsonParsed, null, 2);
      }
    } catch {
      // 保持反转义后的纯文本
    }

    return unescaped !== trimmed ? unescaped : null;
  } catch {
    return null;
  }
}

export const unescapeRule = {
  id: 'string_unescape',
  category: TRANSFORM_CATEGORIES.CLEAN,
  icon: Code2,
  labelKey: 'transforms.stringUnescape',
  titleKey: 'transforms.stringUnescapeTitle',
  priority: 45,
  previewable: false,

  match: (text) => {
    return safeUnescape(text) !== null;
  },

  apply: (text) => {
    const unescaped = safeUnescape(text);
    return unescaped !== null ? unescaped : text;
  },
};
