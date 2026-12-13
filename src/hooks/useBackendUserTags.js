import { useEffect, useRef, useState } from 'react';
import { getUserTags } from '../services/clipboardService';

/**
 * Shared debounced backend user-tag loader with race & unmount protection.
 * Replaces duplicate inline tag-fetching effects across History, Collection, and Preview.
 * @param {{
 *   enabled?: boolean,
 *   query?: string,
 *   refreshKey?: number | string,
 *   limit?: number,
 *   debounceMs?: number,
 * }} [options]
 */
function useBackendUserTags({
  enabled = true,
  query = '',
  refreshKey = 0,
  limit = 50,
  debounceMs = 150,
} = {}) {
  const [tags, setTags] = useState([]);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const reqSeq = ++seqRef.current;

    const timer = setTimeout(() => {
      getUserTags(query, limit)
        .then((result) => {
          if (cancelled || seqRef.current !== reqSeq) return;
          setTags(Array.isArray(result) ? result : []);
        })
        .catch(() => {
          // Keep previous tags on transient IPC errors.
        });
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [debounceMs, enabled, limit, query, refreshKey]);

  return tags;
}

export default useBackendUserTags;
