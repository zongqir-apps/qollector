import { useEffect } from 'react';
import { hasActiveModalOverlay } from '../../utils/domHelpers';

function useEscapeDismiss(enabled, onDismiss) {
  useEffect(() => {
    if (!enabled || typeof onDismiss !== 'function') return undefined;

    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key !== 'Escape') return;
      if (hasActiveModalOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss(event);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, onDismiss]);
}

export default useEscapeDismiss;
