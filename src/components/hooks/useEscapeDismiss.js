import { useEffect, useRef } from 'react';
import { hasActiveModalOverlay } from '../../utils/domHelpers';
import { hasActiveModalLayer, registerModalLayer } from '../shared/modalStack';

function useEscapeDismiss(enabled, onDismiss, options = {}) {
  const allowInModal = Boolean(options?.allowInModal);
  const priority = Number.isFinite(options?.priority) ? options.priority : 0;
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!enabled) return undefined;

    if (allowInModal) {
      const layer = registerModalLayer({
        priority,
        onDismiss: (event) => onDismissRef.current?.(event),
      });
      return () => layer.unregister();
    }

    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) {
        return;
      }
      if (event.key !== 'Escape') return;
      if (hasActiveModalLayer() || hasActiveModalOverlay()) return;
      if (typeof onDismissRef.current !== 'function') return;
      event.preventDefault();
      event.stopPropagation();
      onDismissRef.current(event);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, allowInModal, priority]);
}

export default useEscapeDismiss;
