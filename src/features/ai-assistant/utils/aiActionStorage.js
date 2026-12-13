/**
 * AI 动作持久化与管理中枢（解耦 Display Name 与 Prompt）
 * 支持通用文本与代码/日志情境感知
 */

import {
  AI_CUSTOM_ACTIONS_STORAGE_KEY,
  AI_PRESET_OVERRIDES_STORAGE_KEY,
  AI_LEGACY_CUSTOM_ACTIONS_V2_STORAGE_KEY,
} from '../../../constants/storageKeys.js';

export const AI_CUSTOM_ACTIONS_KEY = AI_CUSTOM_ACTIONS_STORAGE_KEY;
export const AI_PRESET_OVERRIDES_KEY = AI_PRESET_OVERRIDES_STORAGE_KEY;

// 通用文本场景预设（人话、清晰直白、零黑话）
export const DEFAULT_AI_ACTIONS = Object.freeze([
  {
    id: 'builtin_summary',
    name: '核心要点',
    prompt:
      '请提炼并总结出这段内容的核心要点与关键结论，按重要度条理化呈现，语言精炼，直奔主题，避免无用废话。',
    isPreset: true,
    category: 'text',
    order: 0,
  },
  {
    id: 'builtin_polish',
    name: '整理润色',
    prompt:
      '对文本进行语句润色与排版规整：消除口语重复与停顿，修正错别字和病句，整理为自然流畅、标点规范的书面规范文本，保持原意不变。',
    isPreset: true,
    category: 'text',
    order: 1,
  },
  {
    id: 'builtin_explain',
    name: '大白话解释',
    prompt:
      '用通俗直白的大白话解释这段内容的核心含义、背景和逻辑机理，深入浅出，让非专业人士也能一眼读懂。',
    isPreset: true,
    category: 'text',
    order: 2,
  },
]);

// 代码与错误日志场景预设（专业针对代码解读、错误排查诊断与重构）
export const CODE_LOG_AI_ACTIONS = Object.freeze([
  {
    id: 'builtin_code_explain',
    name: '代码解释',
    prompt:
      '深入浅出地解释这段代码或命令的执行逻辑、关键入参和工作机制，重点说明核心流程与设计意图。',
    isPreset: true,
    category: 'code_log',
    order: 0,
  },
  {
    id: 'builtin_debug_diagnose',
    name: '排错诊断',
    prompt:
      '深度分析此段报错日志、异常堆栈或代码逻辑缺陷的根本原因，准确指出问题发生位置，并给出直接可运行的修复代码或具体排查方案。',
    isPreset: true,
    category: 'code_log',
    order: 1,
  },
  {
    id: 'builtin_code_refactor',
    name: '规范重构',
    prompt:
      '对这段代码进行重构与健壮性优化：消除代码坏味道、规范命名与边界防御，提升执行效率与可维护性，并输出优化后的完整代码。',
    isPreset: true,
    category: 'code_log',
    order: 2,
  },
]);

const EN_DEFAULT_AI_ACTIONS = Object.freeze([
  {
    id: 'builtin_summary',
    name: 'Key Points',
    prompt:
      'Extract and summarize the key points and main conclusions from this content in clear, prioritized bullets. Be concise and direct.',
    isPreset: true,
    category: 'text',
    order: 0,
  },
  {
    id: 'builtin_polish',
    name: 'Polish Text',
    prompt:
      'Polish and clean up this text: remove repetition and filler, fix typos and grammar, and format it cleanly while preserving the original meaning.',
    isPreset: true,
    category: 'text',
    order: 1,
  },
  {
    id: 'builtin_explain',
    name: 'Plain Explain',
    prompt:
      'Explain the core meaning, background, and logic of this content in plain, everyday language that a non-specialist can understand immediately.',
    isPreset: true,
    category: 'text',
    order: 2,
  },
]);

const EN_CODE_LOG_AI_ACTIONS = Object.freeze([
  {
    id: 'builtin_code_explain',
    name: 'Explain Code',
    prompt:
      'Clearly explain the execution flow, key inputs, and design intent of this code or command.',
    isPreset: true,
    category: 'code_log',
    order: 0,
  },
  {
    id: 'builtin_debug_diagnose',
    name: 'Diagnose Bug',
    prompt:
      'Analyze the root cause of this error log, stack trace, or code defect, pinpoint where it occurs, and provide a concrete fix or troubleshooting steps.',
    isPreset: true,
    category: 'code_log',
    order: 1,
  },
  {
    id: 'builtin_code_refactor',
    name: 'Refactor Code',
    prompt:
      'Refactor this code for clarity and robustness: remove code smells, improve naming and edge-case handling, and output the complete improved code.',
    isPreset: true,
    category: 'code_log',
    order: 2,
  },
]);

function isEnglishLanguage(language) {
  return typeof language === 'string' && language.trim().length > 0 && !language.toLowerCase().startsWith('zh');
}

function getLocalizedPresets(detectedMode, language) {
  const useEnglish = isEnglishLanguage(language);
  if (detectedMode === 'code_log') {
    return useEnglish ? EN_CODE_LOG_AI_ACTIONS : CODE_LOG_AI_ACTIONS;
  }
  return useEnglish ? EN_DEFAULT_AI_ACTIONS : DEFAULT_AI_ACTIONS;
}

function findBuiltinPresetVariants(id) {
  return [
    ...DEFAULT_AI_ACTIONS,
    ...CODE_LOG_AI_ACTIONS,
    ...EN_DEFAULT_AI_ACTIONS,
    ...EN_CODE_LOG_AI_ACTIONS,
  ].filter((preset) => preset.id === id);
}

/**
 * 轻量且高准确率的内容特征探测器
 * 判断文本是否属于代码片段、执行命令、异常堆栈或格式化数据
 */
export function detectContentType(text = '', sourceType = 'text') {
  if (sourceType === 'code') return 'code_log';
  if (!text || typeof text !== 'string') return 'text';

  const trimmed = text.trim();
  if (trimmed.length < 6) return 'text';

  // 1. 异常报错 / 堆栈探测
  const hasErrorPattern =
    /(?:\b(?:Error|Exception|Traceback|fatal error|panic:|failed with exit code)\b)|(?:^\s*at\s+[\w$./<>]+:\d+:\d+)|(?:\[ERROR\]|\[FATAL\]|\[CRITICAL\])/im.test(
      trimmed,
    );
  if (hasErrorPattern) return 'code_log';

  // 2. 常见开发语言关键字与语法结构
  const hasCodeKeywords =
    /(?:^(?:function|class|def|import|export|const|let|var|public|private|protected|async|fn|impl|struct|enum)\s+)|(?:=>\s*\{)|(?:<\/[a-zA-Z0-9]+>)|(?:SELECT\s+.*FROM\s+)|(?:INSERT\s+INTO\s+)|(?:CREATE\s+TABLE\s+)/im.test(
      trimmed,
    );
  if (hasCodeKeywords) return 'code_log';

  // 3. 常见 Shell / CLI 命令行特征
  const hasCliCommand =
    /^(?:curl\s+-|git\s+(?:clone|commit|checkout|pull|push|status|log)|docker\s+(?:run|ps|compose|build)|npm\s+(?:i|run|test|install)|yarn\s+|pnpm\s+|cargo\s+|kubectl\s+|systemctl\s+|grep\s+-|chmod\s+|chown\s+|sudo\s+)/m.test(
      trimmed,
    );
  if (hasCliCommand) return 'code_log';

  // 4. JSON / 配置字面量特征
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'code_log';
    } catch {
      // 忽略普通带括号文本
    }
  }

  return 'text';
}

function isValidAction(item) {
  return (
    item &&
    typeof item.id === 'string' &&
    item.id.trim().length > 0 &&
    typeof item.name === 'string' &&
    item.name.trim().length > 0 &&
    typeof item.prompt === 'string' &&
    item.prompt.trim().length > 0
  );
}

function getPresetOverrides() {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(AI_PRESET_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function savePresetOverrides(overrides) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.setItem(AI_PRESET_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
}

function getCustomActions() {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(AI_CUSTOM_ACTIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(isValidAction);
      }
    }

    // 尝试迁移 v2 中用户自建的动作（custom_*）
    const legacyRaw = window.localStorage.getItem(AI_LEGACY_CUSTOM_ACTIONS_V2_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw);
      if (Array.isArray(legacyParsed)) {
        const customOnly = legacyParsed.filter(
          (item) => isValidAction(item) && String(item.id).startsWith('custom_'),
        );
        if (customOnly.length > 0) {
          try {
            saveCustomActions(customOnly);
          } catch (migrateError) {
            console.warn('[AIActionStorage] Failed to persist migrated v2 custom actions:', migrateError);
          }
          return customOnly;
        }
      }
    }
  } catch (error) {
    console.warn('[AIActionStorage] Failed to read custom actions:', error);
  }
  return [];
}

function saveCustomActions(actions) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const listToSave = (actions || []).map((action, index) => ({
    id: action.id,
    name: action.name.trim(),
    prompt: action.prompt.trim(),
    isPreset: false,
    order: index,
  }));
  window.localStorage.setItem(AI_CUSTOM_ACTIONS_STORAGE_KEY, JSON.stringify(listToSave));
}

/**
 * 获取指定情境下生效的全部 AI 动作列表（预设 + 自定义）
 * @param {string | { mode?: string, sourceText?: string, sourceType?: string, language?: string }} [options]
 */
export function getAiActions(options = {}) {
  const { mode = 'auto', sourceText = '', sourceType = 'text', language = 'zh-CN' } =
    typeof options === 'string' ? { mode: options } : options;

  const detectedMode =
    mode === 'auto' ? detectContentType(sourceText, sourceType) : mode;

  const basePresets = getLocalizedPresets(detectedMode, language);

  const overrides = getPresetOverrides();
  const customActions = getCustomActions();

  const effectivePresets = basePresets.map((preset, index) => {
    const override = overrides[preset.id];
    return {
      ...preset,
      name: override?.name || preset.name,
      prompt: override?.prompt || preset.prompt,
      isPreset: true,
      order: index,
    };
  });

  return [...effectivePresets, ...customActions];
}

export function addAiAction({ name, prompt }) {
  const trimmedName = (name || '').trim();
  const trimmedPrompt = (prompt || '').trim();

  if (!trimmedName || !trimmedPrompt) {
    throw new Error('Action name and prompt cannot be empty');
  }

  const currentCustom = getCustomActions();
  const newAction = {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    prompt: trimmedPrompt,
    isPreset: false,
    order: currentCustom.length,
  };

  const next = [...currentCustom, newAction];
  saveCustomActions(next);
  return newAction;
}

/**
 * 修改某条动作（名称或 Prompt，预设动作只覆盖实际变更的字段，避免仅改 Prompt 时冻结本地化名称）
 */
export function updateAiAction(id, { name, prompt }) {
  const trimmedName = (name || '').trim();
  const trimmedPrompt = (prompt || '').trim();

  if (!trimmedName || !trimmedPrompt) {
    throw new Error('Action name and prompt cannot be empty');
  }

  const presetVariants = findBuiltinPresetVariants(id);
  if (presetVariants.length > 0) {
    const overrides = getPresetOverrides();
    const isDefaultName = presetVariants.some((variant) => variant.name === trimmedName);
    const isDefaultPrompt = presetVariants.some((variant) => variant.prompt === trimmedPrompt);
    const nextOverride = {};
    if (!isDefaultName) nextOverride.name = trimmedName;
    if (!isDefaultPrompt) nextOverride.prompt = trimmedPrompt;

    if (Object.keys(nextOverride).length === 0) {
      delete overrides[id];
    } else {
      overrides[id] = nextOverride;
    }
    savePresetOverrides(overrides);
    return { id, name: trimmedName, prompt: trimmedPrompt, isPreset: true };
  }

  const currentCustom = getCustomActions();
  const index = currentCustom.findIndex((a) => a.id === id);
  if (index === -1) {
    throw new Error(`Action with id ${id} not found`);
  }

  const updated = {
    ...currentCustom[index],
    name: trimmedName,
    prompt: trimmedPrompt,
  };

  const next = [...currentCustom];
  next[index] = updated;
  saveCustomActions(next);
  return updated;
}

export function deleteAiAction(id) {
  if (findBuiltinPresetVariants(id).length > 0) {
    throw new Error('Preset action cannot be deleted');
  }

  const currentCustom = getCustomActions();
  const next = currentCustom.filter((a) => a.id !== id);
  saveCustomActions(next);
  return next;
}

export function resetAiAction(id, language = 'zh-CN') {
  const overrides = getPresetOverrides();
  if (overrides[id]) {
    delete overrides[id];
    savePresetOverrides(overrides);
  }

  const allPresets = isEnglishLanguage(language)
    ? [...EN_DEFAULT_AI_ACTIONS, ...EN_CODE_LOG_AI_ACTIONS]
    : [...DEFAULT_AI_ACTIONS, ...CODE_LOG_AI_ACTIONS];
  return allPresets.find((p) => p.id === id) || null;
}

export function resetAllAiActions(mode = 'auto', language = 'zh-CN') {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(AI_PRESET_OVERRIDES_STORAGE_KEY);
  }
  return getAiActions({ mode, language });
}
