import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';
import {
  createSerializedGeneralConfigPatcher,
  mapGeneralConfigToStorePatch,
} from './generalConfigPatcherCore.js';

export { createSerializedGeneralConfigPatcher, mapGeneralConfigToStorePatch };

export default function useGeneralConfigPatcher(initialConfig, options = {}) {
  const isReady = options?.isReady !== false;
  const [generalConfig, setGeneralConfigState] = useState(initialConfig);
  const generalConfigRef = useRef(generalConfig);
  const isReadyRef = useRef(isReady);

  useEffect(() => {
    isReadyRef.current = isReady;
  }, [isReady]);

  const setGeneralConfig = useCallback((nextOrUpdater) => {
    const next = typeof nextOrUpdater === 'function'
      ? nextOrUpdater(generalConfigRef.current)
      : nextOrUpdater;
    generalConfigRef.current = next;
    setGeneralConfigState(next);
  }, []);

  const patcherRef = useRef(null);
  const getPatcher = useCallback(() => {
    if (!patcherRef.current) {
      patcherRef.current = createSerializedGeneralConfigPatcher({
        getCurrentConfig: () => generalConfigRef.current,
        setConfigState: setGeneralConfig,
        invokeSave: (config) => invoke('update_general_config', { config }),
        syncToStore: (patch) => {
          const storePatch = mapGeneralConfigToStorePatch(patch);
          if (Object.keys(storePatch).length > 0) {
            useAppStore.getState().patchGeneralSettings(storePatch);
          }
        },
        isReady: () => Boolean(isReadyRef.current),
      });
    }
    return patcherRef.current;
  }, [setGeneralConfig]);

  const patchGeneralConfig = useCallback((patchOrFn) => getPatcher()(patchOrFn), [getPatcher]);
  const flushGeneralConfigWrites = useCallback(() => getPatcher().flush(), [getPatcher]);

  return {
    generalConfig,
    setGeneralConfig,
    patchGeneralConfig,
    flushGeneralConfigWrites,
  };
}
