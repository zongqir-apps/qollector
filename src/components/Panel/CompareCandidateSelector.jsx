import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { hasActiveModalOverlay } from '../../utils/domHelpers';
import { buildCandidatePreview } from './utils/compareDiff';

const SIDES = [
  { key: 'left', labelKey: 'panel.compareChooseLeft', menuId: 'compare-selector-left-menu' },
  { key: 'right', labelKey: 'panel.compareChooseRight', menuId: 'compare-selector-right-menu' },
];

function CompareCandidateSelector({
  t,
  candidateItems,
  leftItem,
  rightItem,
  openSelectorSide,
  onOpenSelectorSideChange,
  onSelectComparedItem,
}) {
  const [selectorActiveIndex, setSelectorActiveIndex] = useState({ left: 0, right: 0 });
  const selectorAreaRef = useRef(null);
  const selectorTriggerRefs = useRef({ left: null, right: null });
  const selectorOptionRefs = useRef({ left: [], right: [] });

  // Trim stale option refs when candidate list shrinks
  useEffect(() => {
    selectorOptionRefs.current.left.length = candidateItems.length;
    selectorOptionRefs.current.right.length = candidateItems.length;
  }, [candidateItems.length]);

  const getSelectedIndexBySide = useCallback((side) => {
    if (!leftItem || !rightItem) return 0;
    const selectedId = side === 'left' ? leftItem.id : rightItem.id;
    const idx = candidateItems.findIndex((item) => item.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [leftItem, rightItem, candidateItems]);

  const openSelector = useCallback((side) => {
    const selectedIndex = getSelectedIndexBySide(side);
    setSelectorActiveIndex((prev) => ({ ...prev, [side]: selectedIndex }));
    onOpenSelectorSideChange(side);
  }, [getSelectedIndexBySide, onOpenSelectorSideChange]);

  const closeSelector = useCallback((restoreFocus = false) => {
    const closingSide = openSelectorSide;
    onOpenSelectorSideChange(null);
    if (restoreFocus && closingSide) {
      requestAnimationFrame(() => {
        selectorTriggerRefs.current[closingSide]?.focus();
      });
    }
  }, [openSelectorSide, onOpenSelectorSideChange]);

  useEffect(() => {
    if (!openSelectorSide) return undefined;

    const handlePointerDown = (event) => {
      const root = selectorAreaRef.current;
      if (!root || root.contains(event.target)) return;
      onOpenSelectorSideChange(null);
    };

    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key !== 'Escape') return;
      if (hasActiveModalOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      closeSelector(true);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [openSelectorSide, onOpenSelectorSideChange, closeSelector]);

  useEffect(() => {
    if (!openSelectorSide) return;
    const side = openSelectorSide;
    const optionEl = selectorOptionRefs.current[side]?.[selectorActiveIndex[side]];
    if (optionEl?.scrollIntoView) {
      optionEl.scrollIntoView({ block: 'nearest' });
    }
  }, [openSelectorSide, selectorActiveIndex]);

  const stepSelectorHighlight = useCallback((side, direction) => {
    if (!candidateItems.length) return;
    setSelectorActiveIndex((prev) => {
      const current = typeof prev[side] === 'number' ? prev[side] : 0;
      const total = candidateItems.length;
      const next = (current + direction + total) % total;
      return { ...prev, [side]: next };
    });
  }, [candidateItems]);

  const pickActiveSelectorOption = useCallback((side) => {
    const activeIdx = selectorActiveIndex[side];
    const target = candidateItems[activeIdx];
    if (!target) return;
    onSelectComparedItem(side, target.id);
  }, [selectorActiveIndex, candidateItems, onSelectComparedItem]);

  const handleSelectorTriggerKeyDown = useCallback((side, event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (openSelectorSide !== side) {
        openSelector(side);
        return;
      }
      stepSelectorHighlight(side, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (openSelectorSide !== side) {
        openSelector(side);
        return;
      }
      stepSelectorHighlight(side, -1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (openSelectorSide !== side) {
        openSelector(side);
        return;
      }
      pickActiveSelectorOption(side);
      return;
    }
    if (event.key === 'Escape' && openSelectorSide === side) {
      event.preventDefault();
      event.stopPropagation();
      closeSelector(true);
    }
  }, [openSelectorSide, openSelector, stepSelectorHighlight, pickActiveSelectorOption, closeSelector]);

  const handleSelectorMenuKeyDown = useCallback((side, event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      stepSelectorHighlight(side, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      stepSelectorHighlight(side, -1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      pickActiveSelectorOption(side);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSelector(true);
      return;
    }
    if (event.key === 'Tab') {
      closeSelector(false);
    }
  }, [stepSelectorHighlight, pickActiveSelectorOption, closeSelector]);

  return (
    <div className="compare-panel-selection" ref={selectorAreaRef}>
      <div className="compare-selector-row">
        {SIDES.map(({ key: side, labelKey, menuId }) => {
          const currentItem = side === 'left' ? leftItem : rightItem;
          const previewLabel = buildCandidatePreview(currentItem, t);
          const isOpen = openSelectorSide === side;
          return (
            <section key={side} className="compare-selector-group" aria-label={t(labelKey)}>
              <div className="compare-selector-title">{t(labelKey)}</div>
              <div className="compare-selector-controls">
                <div className="compare-selector-selectwrap">
                  <button
                    type="button"
                    className={`compare-selector-pill compare-selector-trigger ${isOpen ? 'active' : ''}`}
                    onClick={() => (isOpen ? closeSelector(false) : openSelector(side))}
                    onKeyDown={(event) => handleSelectorTriggerKeyDown(side, event)}
                    title={previewLabel}
                    aria-haspopup="listbox"
                    aria-expanded={isOpen}
                    aria-controls={menuId}
                    ref={(node) => { selectorTriggerRefs.current[side] = node; }}
                  >
                    <span className="compare-selector-value">{previewLabel}</span>
                  </button>
                  {isOpen && (
                    <div
                      className="compare-selector-menu"
                      role="listbox"
                      id={menuId}
                      aria-label={t(labelKey)}
                      onKeyDown={(event) => handleSelectorMenuKeyDown(side, event)}
                    >
                      {candidateItems.map((item, index) => {
                        const optionLabel = buildCandidatePreview(item, t);
                        const isSelected = item.id === currentItem.id;
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            key={`${side}-option-${item.id}`}
                            className={`compare-selector-option ${isSelected ? 'active' : ''} ${selectorActiveIndex[side] === index ? 'hovered' : ''}`}
                            onClick={() => onSelectComparedItem(side, item.id)}
                            onMouseEnter={() => setSelectorActiveIndex((prev) => ({ ...prev, [side]: index }))}
                            title={optionLabel}
                            ref={(node) => { selectorOptionRefs.current[side][index] = node; }}
                          >
                            <span className="compare-selector-option-value">{optionLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default memo(CompareCandidateSelector);
