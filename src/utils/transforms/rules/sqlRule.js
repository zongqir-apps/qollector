import { Database } from 'lucide-react';
import { format as formatSql } from 'sql-formatter';
import { TRANSFORM_CATEGORIES } from '../types.js';

const LEADING_SQL_COMMENTS_RE = /^(?:\s*(?:--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/))*\s*/;

const isLikelySqlStatement = (trimmed) => {
  const body = trimmed.replace(LEADING_SQL_COMMENTS_RE, '');
  if (!body) return false;

  if (/^SELECT\b/i.test(body)) {
    return /\b(?:FROM|WHERE|JOIN|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|UNION|AS|DISTINCT|CASE)\b|\*/i.test(body);
  }
  if (/^(?:INSERT|REPLACE)\s+INTO\b/i.test(body)) {
    return /\b(?:VALUES|SELECT|SET)\b/i.test(body);
  }
  if (/^UPDATE\b/i.test(body)) {
    return /\bSET\b/i.test(body);
  }
  if (/^DELETE\s+FROM\b/i.test(body)) {
    return true;
  }
  if (/^(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:TABLE|VIEW|INDEX|TRIGGER|FUNCTION|PROCEDURE)|ALTER\s+TABLE|DROP\s+(?:TABLE|VIEW|INDEX|TRIGGER)|TRUNCATE\s+TABLE)\b/i.test(body)) {
    return true;
  }
  if (/^WITH\s+(?:RECURSIVE\s+)?[a-zA-Z0-9_`"[\]]+\s*(?:\([^)]*\)\s*)?AS\s*\(/i.test(body)) {
    return true;
  }
  if (/^EXPLAIN\s+(?:ANALYZE\s+|QUERY\s+PLAN\s+)?(?:SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(body)) {
    return true;
  }
  return false;
};

/**
 * 诊断并美化 SQL 语句
 * @param {string} text
 * @returns {string|null}
 */
export function safeFormatSql(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length < 15 || trimmed.length > 200000) return null;

  if (!isLikelySqlStatement(trimmed)) {
    return null;
  }

  try {
    const formatted = formatSql(trimmed, {
      language: 'sql',
      keywordCase: 'upper',
    }).trim();
    return formatted !== trimmed ? formatted : null;
  } catch {
    return null;
  }
}

export const sqlRule = {
  id: 'sql_pretty',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: Database,
  labelKey: 'transforms.sqlPretty',
  titleKey: 'transforms.sqlPrettyTitle',
  priority: 65,
  previewable: false,

  match: (text) => {
    return safeFormatSql(text) !== null;
  },

  apply: (text) => {
    const formatted = safeFormatSql(text);
    return formatted !== null ? formatted : text;
  },
};
