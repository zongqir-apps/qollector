import { useCallback, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import useIsMounted from '../../hooks/useIsMounted';

/**
 * Runs a foreground-window diagnostic probe while temporarily hiding Qollect,
 * guaranteeing the window is always restored, preventing concurrent probes,
 * and avoiding unhandled rejections if `hide()` fails.
 */
function useWindowHiddenProbe() {
  const mountedRef = useIsMounted();
  const activeProbeRef = useRef(null);
  const [activeProbeId, setActiveProbeId] = useState(null);

  const runHiddenProbe = useCallback(async (probeId, task) => {
    if (activeProbeRef.current) {
      return { ok: false, skipped: true };
    }
    activeProbeRef.current = probeId;
    setActiveProbeId(probeId);

    const appWindow = getCurrentWindow();
    let hidden = false;
    try {
      await appWindow.hide();
      hidden = true;
      const result = await task();
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error };
    } finally {
      if (hidden) {
        await appWindow.show().catch(() => {});
        await appWindow.setFocus().catch(() => {});
      }
      activeProbeRef.current = null;
      if (mountedRef.current) {
        setActiveProbeId(null);
      }
    }
  }, [mountedRef]);

  return { activeProbeId, runHiddenProbe };
}

export default useWindowHiddenProbe;
