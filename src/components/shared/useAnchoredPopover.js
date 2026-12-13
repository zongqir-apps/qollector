import { useEffect, useMemo, useState } from 'react';
import useModalLayer from '../hooks/useModalLayer';

/**
 * Shared viewport-clamped popover positioning + unified LIFO Escape layer hook
 * used by QuickTagPopover and QuickNotePopover.
 * @param {{
 *   isOpen?: boolean,
 *   popoverRef?: { current: HTMLElement | null } | null,
 *   anchorPosition?: { top?: number, bottom?: number, left?: number, x?: number, y?: number } | null,
 *   isMiniMode?: boolean,
 *   width?: number,
 *   estimatedHeight?: number,
 *   viewportPadding?: number,
 *   gap?: number,
 *   maxWidthExtra?: number,
 *   onClose?: () => void,
 *   canDismiss?: boolean | (() => boolean),
 * }} [options]
 */
function useAnchoredPopover({
  isOpen = true,
  popoverRef = null,
  anchorPosition = null,
  isMiniMode = false,
  width = 300,
  estimatedHeight = 280,
  viewportPadding = 10,
  gap = 6,
  maxWidthExtra = 0,
  onClose = undefined,
  canDismiss = true,
} = {}) {
  useModalLayer({
    isOpen,
    containerRef: popoverRef,
    onDismiss: () => onClose?.(),
    canDismiss,
    autoFocus: false,
    priority: 20,
  });

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? (window.innerWidth || 800) : 800,
    height: typeof window !== 'undefined' ? (window.innerHeight || 600) : 600,
  }));

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;
    const handleResize = () => {
      setViewport((prev) => {
        const nextWidth = window.innerWidth || 800;
        const nextHeight = window.innerHeight || 600;
        if (prev.width === nextWidth && prev.height === nextHeight) return prev;
        return { width: nextWidth, height: nextHeight };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOpen]);

  return useMemo(() => {
    if (typeof window === 'undefined') {
      return { positionStyle: {}, placement: 'bottom' };
    }
    const winWidth = viewport.width;
    const winHeight = viewport.height;

    if (isMiniMode || winWidth <= 420) {
      return {
        positionStyle: {
          position: 'fixed',
          bottom: `${viewportPadding}px`,
          left: '50%',
          transform: 'translateX(-50%)',
          width: `calc(100vw - ${viewportPadding * 2}px)`,
          maxWidth: `${width + maxWidthExtra}px`,
          zIndex: 'var(--z-popover)',
        },
        placement: 'bottom',
      };
    }

    if (!anchorPosition) {
      return {
        positionStyle: {
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: `${width}px`,
          zIndex: 'var(--z-popover)',
        },
        placement: 'bottom',
      };
    }

    let top = viewportPadding;
    let left = viewportPadding;
    let placement = 'bottom';

    if ('bottom' in anchorPosition && Number.isFinite(anchorPosition.bottom)) {
      const anchorBottom = anchorPosition.bottom;
      const anchorTop = Number.isFinite(anchorPosition.top) ? anchorPosition.top : anchorBottom;
      const spaceBelow = winHeight - (anchorBottom + gap);
      const spaceAbove = anchorTop - gap;

      if (spaceBelow >= estimatedHeight + viewportPadding || spaceBelow >= spaceAbove) {
        top = anchorBottom + gap;
        placement = 'bottom';
      } else {
        top = Math.max(viewportPadding, anchorTop - estimatedHeight - gap);
        placement = 'top';
      }
      left = Number.isFinite(anchorPosition.left) ? anchorPosition.left : viewportPadding;
    } else {
      const anchorY = Number.isFinite(anchorPosition.y) ? anchorPosition.y : 100;
      const anchorX = Number.isFinite(anchorPosition.x) ? anchorPosition.x : 100;
      const spaceBelow = winHeight - (anchorY + gap);
      const spaceAbove = anchorY - gap;

      if (spaceBelow >= estimatedHeight + viewportPadding || spaceBelow >= spaceAbove) {
        top = anchorY + gap;
        placement = 'bottom';
      } else {
        top = Math.max(viewportPadding, anchorY - estimatedHeight - gap);
        placement = 'top';
      }
      left = anchorX - 32;
    }

    const maxLeft = Math.max(viewportPadding, winWidth - width - viewportPadding);
    const maxTop = Math.max(viewportPadding, winHeight - Math.min(estimatedHeight, winHeight - viewportPadding * 2) - viewportPadding);
    left = Math.max(viewportPadding, Math.min(left, maxLeft));
    top = Math.max(viewportPadding, Math.min(top, maxTop));

    return {
      positionStyle: {
        position: 'fixed',
        top: `${Math.round(top)}px`,
        left: `${Math.round(left)}px`,
        width: `${width}px`,
        zIndex: 'var(--z-popover)',
      },
      placement,
    };
  }, [anchorPosition, estimatedHeight, gap, isMiniMode, maxWidthExtra, viewport.height, viewport.width, viewportPadding, width]);
}

export default useAnchoredPopover;
