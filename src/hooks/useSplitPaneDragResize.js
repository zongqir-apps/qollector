import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { clampHistoryWidth } from './windowLayoutStorage';

export default function useSplitPaneDragResize({
  workspaceRef,
  isMiniMode,
  rightPanelEnabled,
  showHistoryStream,
  leftWidth,
  setLeftWidth,
  leftWidthRef,
  layoutPreset,
  rememberPresetWidth,
}) {
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  const pendingDragWidthRef = useRef(null);
  const splitWidthRafRef = useRef(null);

  const applyWorkspaceSplitWidth = useCallback((width) => {
    const workspaceEl = workspaceRef.current;
    if (!(workspaceEl instanceof HTMLElement)) return;
    workspaceEl.style.setProperty('--workspace-history-split-width', `${clampHistoryWidth(width)}px`);
  }, [workspaceRef]);

  const clearWorkspaceSplitWidth = useCallback(() => {
    const workspaceEl = workspaceRef.current;
    if (!(workspaceEl instanceof HTMLElement)) return;
    workspaceEl.style.removeProperty('--workspace-history-split-width');
  }, [workspaceRef]);

  const flushPendingDragWidth = useCallback(() => {
    if (splitWidthRafRef.current != null) {
      cancelAnimationFrame(splitWidthRafRef.current);
      splitWidthRafRef.current = null;
    }
    if (pendingDragWidthRef.current == null) return null;
    const nextWidth = clampHistoryWidth(pendingDragWidthRef.current);
    applyWorkspaceSplitWidth(nextWidth);
    return nextWidth;
  }, [applyWorkspaceSplitWidth]);

  const scheduleDragWidthUpdate = useCallback((width) => {
    pendingDragWidthRef.current = clampHistoryWidth(width);
    if (splitWidthRafRef.current != null) return;
    splitWidthRafRef.current = requestAnimationFrame(() => {
      splitWidthRafRef.current = null;
      if (pendingDragWidthRef.current == null) return;
      applyWorkspaceSplitWidth(pendingDragWidthRef.current);
    });
  }, [applyWorkspaceSplitWidth]);

  useLayoutEffect(() => {
    if (isMiniMode || !rightPanelEnabled || !showHistoryStream) {
      clearWorkspaceSplitWidth();
      return;
    }
    applyWorkspaceSplitWidth(leftWidth);
  }, [
    applyWorkspaceSplitWidth,
    clearWorkspaceSplitWidth,
    isMiniMode,
    leftWidth,
    showHistoryStream,
    rightPanelEnabled,
  ]);

  const handleResizeStart = useCallback((e) => {
    e.preventDefault();
    isDraggingRef.current = true;
    startXRef.current = e.clientX;
    startWidthRef.current = leftWidthRef.current;
    pendingDragWidthRef.current = leftWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [leftWidthRef]);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDraggingRef.current) return;
      const delta = e.clientX - startXRef.current;
      const newWidth = clampHistoryWidth(startWidthRef.current + delta);
      scheduleDragWidthUpdate(newWidth);
    };

    const finishDrag = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      const finalWidth = flushPendingDragWidth() ?? leftWidthRef.current;
      pendingDragWidthRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setLeftWidth(finalWidth);
      if (!isMiniMode && rightPanelEnabled && showHistoryStream) {
        rememberPresetWidth(layoutPreset, finalWidth);
      }
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', finishDrag);
    window.addEventListener('blur', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      if (splitWidthRafRef.current != null) {
        cancelAnimationFrame(splitWidthRafRef.current);
        splitWidthRafRef.current = null;
      }
      pendingDragWidthRef.current = null;
      isDraggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', finishDrag);
      window.removeEventListener('blur', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [
    flushPendingDragWidth,
    isMiniMode,
    layoutPreset,
    leftWidthRef,
    rememberPresetWidth,
    rightPanelEnabled,
    scheduleDragWidthUpdate,
    setLeftWidth,
    showHistoryStream,
  ]);

  return { handleResizeStart };
}
