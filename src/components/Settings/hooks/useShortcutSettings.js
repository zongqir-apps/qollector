import { useEffect, useRef, useState } from 'react';
import { detectClientPlatform } from '../../../store/modules/platformSupport';
import useIsMounted from '../../hooks/useIsMounted';

const SHORTCUT_CONFIG_FIELDS = [
  'toggle_window_shortcut_enabled',
  'toggle_window_shortcut',
  'history_tag_shortcut_enabled',
];

function useShortcutSettings({
  t,
  activeTab,
  generalConfig,
  patchGeneralConfig,
}) {
  const [shortcutError, setShortcutError] = useState('');
  const [recordingTarget, setRecordingTarget] = useState(null);
  const mountedRef = useIsMounted();

  const normalizeShortcutText = (value) => (value || '').trim().toLowerCase();

  const normalizeShortcutToken = (token) => {
    const value = (token || '').trim().toLowerCase();
    if (!value) return '';
    if (value === 'control') return 'ctrl';
    if (value === 'cmd' || value === 'command' || value === 'meta') return 'super';
    if (value === 'option') return 'alt';
    if (value === 'return') return 'enter';
    if (value === 'escape') return 'esc';
    return value;
  };

  const shortcutKey = (shortcut) => {
    const normalized = normalizeShortcutText(shortcut);
    if (!normalized) return '';
    const tokens = normalized
      .split('+')
      .map(normalizeShortcutToken)
      .filter(Boolean);
    if (tokens.length === 0) return '';
    return Array.from(new Set(tokens)).sort().join('+');
  };

  const getShortcutPlatform = () => detectClientPlatform();

  const getPlatformLabel = (platform) => {
    if (platform === 'macos') return 'macOS';
    if (platform === 'windows') return 'Windows';
    if (platform === 'linux') return 'Linux';
    return t('settings.shortcuts.currentOs');
  };

  const getDefaultSuggestedShortcut = () => {
    const platform = getShortcutPlatform();
    if (platform === 'macos') return 'super+alt+x';
    return 'ctrl+alt+x';
  };

  const getTagShortcutDisplay = () => {
    const platform = getShortcutPlatform();
    return platform === 'macos' ? 'super+t' : 'ctrl+t';
  };

  const getReservedShortcutKeys = () => {
    const commonUnsafe = [
      'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+a', 'ctrl+z',
      'ctrl+t', 'ctrl+m', 'alt+l',
    ];
    const byPlatform = {
      windows: [...commonUnsafe, 'alt+tab', 'alt+f4', 'super+l', 'super+d', 'super+tab', 'ctrl+alt+delete'],
      macos: [...commonUnsafe, 'super+c', 'super+v', 'super+x', 'super+a', 'super+z', 'super+t', 'super+q', 'super+tab', 'super+space', 'ctrl+space', 'super+h'],
      linux: [...commonUnsafe, 'alt+tab', 'alt+f4', 'super+l'],
      other: [...commonUnsafe, 'alt+tab'],
    };
    const platform = getShortcutPlatform();
    const source = byPlatform[platform] || byPlatform.other;
    return new Set(source.map(shortcutKey).filter(Boolean));
  };

  const isReservedShortcut = (shortcut) => {
    const key = shortcutKey(shortcut);
    if (!key) return false;
    return getReservedShortcutKeys().has(key);
  };

  const validateShortcutConfigDraft = (draft) => {
    const toggleShortcut = normalizeShortcutText(draft.toggle_window_shortcut || '');

    if (draft.toggle_window_shortcut_enabled && isReservedShortcut(toggleShortcut)) {
      return t('settings.shortcuts.recordReserved', { shortcut: toggleShortcut });
    }

    return '';
  };

  const saveShortcutConfig = async (updated) => {
    setShortcutError('');
    const shortcutValidationError = validateShortcutConfigDraft(updated);
    if (shortcutValidationError) {
      setShortcutError(shortcutValidationError);
      return false;
    }
    const patch = {};
    SHORTCUT_CONFIG_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(updated, field)) {
        patch[field] = updated[field];
      }
    });
    const result = await patchGeneralConfig(patch);
    if (result?.ok) {
      return true;
    }
    if (result?.skipped) {
      return false;
    }
    const error = result?.error;
    const message = typeof error === 'string'
      ? error
      : String(error || t('settings.shortcuts.saveFailed'));
    const enrichedMessage = message.includes('Failed to register shortcut')
      ? `${message} ${t('settings.shortcuts.occupiedHintOne', {
        platform: getPlatformLabel(getShortcutPlatform()),
        shortcut: getDefaultSuggestedShortcut(),
      })}`
      : message;
    if (mountedRef.current) {
      setShortcutError(enrichedMessage);
    }
    console.error('Failed to save shortcut config:', error);
    return false;
  };

  const getShortcutPrimaryKey = (event) => {
    const { code, key } = event;

    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();

    const specialKeyMap = {
      Space: 'space',
      Enter: 'enter',
      Escape: 'esc',
      Tab: 'tab',
      Backspace: 'backspace',
      Delete: 'delete',
      Insert: 'insert',
      Home: 'home',
      End: 'end',
      PageUp: 'pageup',
      PageDown: 'pagedown',
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
      Backquote: '`',
    };
    if (specialKeyMap[code]) return specialKeyMap[code];

    const normalizedKey = (key || '').toLowerCase();
    if (/^[a-z0-9]$/.test(normalizedKey)) return normalizedKey;
    return null;
  };

  const toRecordedShortcut = (event) => {
    const modifierCodes = new Set([
      'ControlLeft',
      'ControlRight',
      'ShiftLeft',
      'ShiftRight',
      'AltLeft',
      'AltRight',
      'MetaLeft',
      'MetaRight',
    ]);

    if (modifierCodes.has(event.code)) {
      return { shortcut: null, error: t('settings.shortcuts.recordNeedPrimary') };
    }

    const primary = getShortcutPrimaryKey(event);
    if (!primary) {
      return { shortcut: null, error: t('settings.shortcuts.recordUnsupported') };
    }

    const modifiers = [];
    if (event.ctrlKey) modifiers.push('ctrl');
    if (event.altKey) modifiers.push('alt');
    if (event.shiftKey) modifiers.push('shift');
    if (event.metaKey) modifiers.push('super');

    if (modifiers.length === 0) {
      return { shortcut: null, error: t('settings.shortcuts.recordNeedModifier') };
    }

    const recorded = `${modifiers.join('+')}+${primary}`;
    if (isReservedShortcut(recorded)) {
      return {
        shortcut: null,
        error: t('settings.shortcuts.recordReserved', { shortcut: recorded }),
      };
    }

    return { shortcut: recorded, error: null };
  };

  const startShortcutRecording = (target) => {
    setShortcutError('');
    setRecordingTarget(target);
  };

  const stopShortcutRecording = () => {
    setRecordingTarget(null);
  };

  const restoreShortcutDefaults = async () => {
    setRecordingTarget(null);
    await saveShortcutConfig({
      ...generalConfig,
      toggle_window_shortcut_enabled: true,
      toggle_window_shortcut: getDefaultSuggestedShortcut(),
      history_tag_shortcut_enabled: true,
    });
  };

  const effectiveRecordingTarget = activeTab === 'shortcuts' ? recordingTarget : null;

  const toRecordedShortcutRef = useRef(toRecordedShortcut);
  const saveShortcutConfigRef = useRef(saveShortcutConfig);
  useEffect(() => {
    toRecordedShortcutRef.current = toRecordedShortcut;
    saveShortcutConfigRef.current = saveShortcutConfig;
  });

  useEffect(() => {
    if (!effectiveRecordingTarget) return undefined;

    const onRecordKeyDown = async (event) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.repeat) return;
      if (event.key === 'Escape') {
        stopShortcutRecording();
        return;
      }

      const { shortcut, error } = toRecordedShortcutRef.current(event);
      if (!shortcut) {
        setShortcutError(error);
        return;
      }

      stopShortcutRecording();

      if (effectiveRecordingTarget === 'toggle_window_shortcut') {
        await saveShortcutConfigRef.current({
          ...generalConfig,
          toggle_window_shortcut: shortcut,
        });
      }
    };

    window.addEventListener('keydown', onRecordKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onRecordKeyDown, true);
    };
  }, [generalConfig, effectiveRecordingTarget]);

  return {
    normalizeShortcutText,
    shortcutError,
    recordingTarget: effectiveRecordingTarget,
    startShortcutRecording,
    stopShortcutRecording,
    getTagShortcutDisplay,
    restoreShortcutDefaults,
    saveShortcutConfig,
  };
}

export default useShortcutSettings;
