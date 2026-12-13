import { Braces, FileJson, FileCode } from 'lucide-react';
import YAML from 'yaml';
import { TRANSFORM_CATEGORIES } from '../types.js';

const MAX_JSON_PARSE_LENGTH = 500000;

function safeParseJson(text, meta) {
  if (typeof text !== 'string') return null;
  const cache = meta?._evalCache;
  if (cache && cache.has('json')) {
    return cache.get('json');
  }
  const trimmed = text.trim();
  let parsed = null;
  if (
    trimmed.length > 0
    && trimmed.length <= MAX_JSON_PARSE_LENGTH
    && ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))
  ) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }
  if (cache) cache.set('json', parsed);
  return parsed;
}

export const jsonPrettyRule = {
  id: 'json_pretty',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: Braces,
  labelKey: 'transforms.jsonPretty',
  titleKey: 'transforms.jsonPrettyTitle',
  priority: 60,
  previewable: false,

  match: (text, meta) => {
    const parsed = safeParseJson(text, meta);
    if (parsed === null) return false;
    // 如果已经是规范的美化格式（含换行且缩进一致），则不重复推荐美化
    const trimmed = text.trim();
    if (!trimmed.includes('\n')) return true;
    try {
      const formatted = JSON.stringify(parsed, null, 2);
      return formatted !== trimmed;
    } catch {
      return false;
    }
  },

  apply: (text, meta) => {
    const parsed = safeParseJson(text, meta);
    if (parsed === null) return text;
    try {
      return JSON.stringify(parsed, null, 2);
    } catch {
      return text;
    }
  },
};

export const jsonCompactRule = {
  id: 'json_compact',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: FileJson,
  labelKey: 'transforms.jsonCompact',
  titleKey: 'transforms.jsonCompactTitle',
  priority: 61,
  previewable: false,

  match: (text, meta) => {
    if (typeof text !== 'string' || !text.includes('\n')) return false;
    const parsed = safeParseJson(text, meta);
    return parsed !== null;
  },

  apply: (text, meta) => {
    const parsed = safeParseJson(text, meta);
    if (parsed === null) return text;
    try {
      return JSON.stringify(parsed);
    } catch {
      return text;
    }
  },
};

export const jsonToYamlRule = {
  id: 'json_to_yaml',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: FileCode,
  labelKey: 'transforms.jsonToYaml',
  titleKey: 'transforms.jsonToYamlTitle',
  priority: 64,
  previewable: false,

  match: (text, meta) => {
    const parsed = safeParseJson(text, meta);
    return parsed !== null;
  },

  apply: (text, meta) => {
    const parsed = safeParseJson(text, meta);
    if (parsed === null) return text;
    try {
      return YAML.stringify(parsed, { indent: 2 });
    } catch {
      return text;
    }
  },
};

