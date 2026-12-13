import { useEffect, useRef } from 'react';

function useClickOutsideDismiss({
  isOpen,
  wrapperRef,
  onDismiss,
}) {
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleClickOutside = (event) => {
      const wrapper = wrapperRef?.current;
      if (!wrapper) return;
      if (wrapper.contains(event.target)) return;
      onDismissRef.current?.(event);
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, wrapperRef]);
}

export default useClickOutsideDismiss;
