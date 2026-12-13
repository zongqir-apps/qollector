import YAML from 'yaml';
import { FileJson, AlignLeft } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const MAX_YAML_PARSE_LENGTH = 500000;

/**
 * 安全解析 YAML 文本
 * 确保是结构化 YAML（对象或数组），排除纯 JSON（交给 jsonRule 处理）与非结构化纯文本
 * @param {string} text
 * @returns {object|array|null}
 */
const YAML_KV_LINE_RE = /^\s*(?:[a-zA-Z0-9_.-]+|'[^']+'|"[^"]+"):\s*(?:$|\S)/;

export function safeParseYaml(text, meta) {
  if (typeof text !== 'string') return null;
  const cache = meta?._evalCache;
  if (cache && cache.has('yaml')) {
    return cache.get('yaml');
  }
  const storeAndReturn = (val) => {
    if (cache) cache.set('yaml', val);
    return val;
  };

  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_YAML_PARSE_LENGTH) return storeAndReturn(null);

  // 排除纯 JSON 格式（以 { 或 [ 包裹且能被 JSON.parse 解析）
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return storeAndReturn(null);
    } catch {
      // 包含花括号但非标准 JSON，允许按 YAML 继续容错解析
    }
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  // 单行 "Error: Connection refused" 或纯 Markdown 无序列表不是结构化 YAML 配置
  if (lines.length < 2) return storeAndReturn(null);
  const kvLineCount = lines.filter((l) => YAML_KV_LINE_RE.test(l)).length;
  const hasExplicitDocStart = /^---\s*$/m.test(trimmed);
  if (!hasExplicitDocStart && kvLineCount < 2) {
    return storeAndReturn(null);
  }

  try {
    const docs = hasExplicitDocStart ? YAML.parseAllDocuments(trimmed) : null;
    if (docs && docs.length > 1) {
      const validDocs = docs
        .filter((d) => d.errors.length === 0)
        .map((d) => d.toJSON())
        .filter((v) => v !== null && typeof v === 'object');
      return storeAndReturn(validDocs.length > 0 ? validDocs : null);
    }
    const parsed = YAML.parse(trimmed);
    if (parsed !== null && typeof parsed === 'object') {
      return storeAndReturn(parsed);
    }
    return storeAndReturn(null);
  } catch {
    return storeAndReturn(null);
  }
}

export const yamlToJsonRule = {
  id: 'yaml_to_json',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: FileJson,
  labelKey: 'transforms.yamlToJson',
  titleKey: 'transforms.yamlToJsonTitle',
  priority: 62,
  previewable: false,

  match: (text, meta) => {
    return safeParseYaml(text, meta) !== null;
  },

  apply: (text, meta) => {
    const parsed = safeParseYaml(text, meta);
    if (parsed === null) return text;
    try {
      return JSON.stringify(parsed, null, 2);
    } catch {
      return text;
    }
  },
};

export const yamlPrettyRule = {
  id: 'yaml_pretty',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: AlignLeft,
  labelKey: 'transforms.yamlPretty',
  titleKey: 'transforms.yamlPrettyTitle',
  priority: 63,
  previewable: false,

  match: (text, meta) => {
    const parsed = safeParseYaml(text, meta);
    if (parsed === null) return false;
    const trimmed = text.trim();
    if (!trimmed.includes('\n')) return false;
    try {
      const formatted = YAML.stringify(parsed, { indent: 2 }).trim();
      return formatted !== trimmed;
    } catch {
      return false;
    }
  },

  apply: (text, meta) => {
    const parsed = safeParseYaml(text, meta);
    if (parsed === null) return text;
    try {
      return YAML.stringify(parsed, { indent: 2 });
    } catch {
      return text;
    }
  },
};

