import { useEffect, useRef } from 'react';

/**
 * Tracks whether a component is still mounted so async IPC callbacks can bail safely.
 */
function useIsMounted() {
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return mountedRef;
}

export default useIsMounted;
