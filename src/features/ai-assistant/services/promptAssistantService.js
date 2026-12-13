import { invoke } from '@tauri-apps/api/core';

export const runPromptAssistantTask = async (request) => {
  return invoke('run_prompt_assistant_task', { request });
};

const COMMAND_MISSING_RE = /^Command\s+\S+\s+not found|unknown command/i;

export const runCustomAiAction = async ({ content, prompt }) => {
  try {
    return await invoke('run_custom_ai_action', {
      request: { content, prompt },
    });
  } catch (err) {
    // Only fall back when the Tauri IPC command itself is unregistered (dev mock),
    // never on upstream HTTP 404s like "Model 'xxx' not found".
    const errMsg = typeof err === 'string' ? err : String(err?.message || err || '');
    if (COMMAND_MISSING_RE.test(errMsg.trim())) {
      const response = await invoke('run_prompt_assistant_task', {
        request: {
          taskType: 'summarize',
          input: content,
          extraInstruction: prompt,
        },
      });
      return {
        output: response?.output || '',
        model: response?.model || '',
      };
    }
    throw err;
  }
};
