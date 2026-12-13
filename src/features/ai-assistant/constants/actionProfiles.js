const PROFILE_MAP = Object.freeze({
  summarize: {
    taskType: 'summarize',
    supportsTone: true,
    supportsLength: true,
    defaultTone: 'neutral',
    defaultLength: 'short',
    quickOutputPreset: {
      tone: 'professional',
      length: 'short',
      extraInstruction:
        'Treat the input as merged clipboard snippets. Remove duplicates and keep only decision-relevant facts.',
    },
  },
  rewrite: {
    taskType: 'rewrite',
    supportsTone: true,
    supportsLength: true,
    defaultTone: 'neutral',
    defaultLength: 'medium',
    quickOutputPreset: {
      tone: 'professional',
      length: 'medium',
      extraInstruction:
        'Keep all named entities, numbers, and constraints unchanged while improving readability.',
    },
  },
  extract: {
    taskType: 'extract',
    supportsTone: true,
    supportsLength: true,
    defaultTone: 'direct',
    defaultLength: 'short',
    quickOutputPreset: {
      tone: 'direct',
      length: 'short',
      extraInstruction:
        'Prioritize mechanism, contradiction, and one executable principle instead of restating details. Return plain text only, avoid Markdown structure, and make the wording understandable to non-experts.',
    },
  },
  translate: {
    taskType: 'translate',
    supportsTone: false,
    supportsLength: false,
    defaultTone: 'neutral',
    defaultLength: 'medium',
    quickOutputPreset: null,
  },
  reply: {
    taskType: 'reply',
    supportsTone: true,
    supportsLength: true,
    defaultTone: 'friendly',
    defaultLength: 'short',
    quickOutputPreset: {
      tone: 'friendly',
      length: 'short',
      extraInstruction:
        'Return a directly sendable reply with no placeholders and no additional explanation.',
    },
  },
});

const DEFAULT_TASK = 'extract';

const getAiActionProfile = (taskType) => {
  if (taskType && PROFILE_MAP[taskType]) return PROFILE_MAP[taskType];
  return PROFILE_MAP[DEFAULT_TASK];
};

export const getActionExecutionPreset = (taskType, mode = 'panel') => {
  const profile = getAiActionProfile(taskType);
  const quickPreset = mode === 'quick-output' ? profile.quickOutputPreset : null;

  return {
    tone: profile.supportsTone ? (quickPreset?.tone || profile.defaultTone) : null,
    length: profile.supportsLength ? (quickPreset?.length || profile.defaultLength) : null,
    extraInstruction: quickPreset?.extraInstruction || null,
  };
};
