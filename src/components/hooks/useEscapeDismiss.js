import { useEffect, useRef } from 'react';
import { hasActiveModalOverlay } from '../../utils/domHelpers';

function useEscapeDismiss(enabled, onDismiss, options = {}) {
  const allowInModal = Boolean(options?.allowInModal);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!enabled) return undefined;

    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key !== 'Escape') return;
      if (!allowInModal && hasActiveModalOverlay()) return;
      if (typeof onDismissRef.current !== 'function') return;
      event.preventDefault();
      event.stopPropagation();
      onDismissRef.current(event);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, allowInModal]);
}

export default useEscapeDismiss;
