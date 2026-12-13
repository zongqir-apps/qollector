import { useEffect, useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getOverlayPortalTarget } from '../../utils/domHelpers';
import './ImageLightbox.css';

function ImageLightbox({ src, onClose }) {
  const { t } = useTranslation();
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [isPointerDragging, setIsPointerDragging] = useState(false);
  const overlayRef = useRef(null);
  const scaleRef = useRef(1);
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const translateStart = useRef({ x: 0, y: 0 });

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  const handleKeyDown = useCallback((e) => {
    if (e.defaultPrevented || e.isComposing || e.nativeEvent?.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }, [onClose]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [handleKeyDown]);

  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return undefined;
    const handleWheel = (e) => {
      e.preventDefault();
      setScale((prev) => {
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        return Math.min(10, Math.max(0.1, prev + delta * prev));
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const handlePointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    isDragging.current = true;
    setIsPointerDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY };
    translateStart.current = { ...translate };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [translate]);

  const handlePointerMove = useCallback((e) => {
    if (!isDragging.current) return;
    setTranslate({
      x: translateStart.current.x + e.clientX - dragStart.current.x,
      y: translateStart.current.y + e.clientY - dragStart.current.y,
    });
  }, []);

  const handlePointerUp = useCallback(() => {
    isDragging.current = false;
    setIsPointerDragging(false);
  }, []);

  const handlePointerCancel = useCallback(() => {
    isDragging.current = false;
    setIsPointerDragging(false);
  }, []);

  const handleImageDoubleClick = useCallback((e) => {
    e.preventDefault();
    if (scaleRef.current > 1.05) {
      setScale(1);
      setTranslate({ x: 0, y: 0 });
      return;
    }
    setScale(2);
  }, []);

  const handleOverlayClick = useCallback((e) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  const portalTarget = getOverlayPortalTarget();
  if (!portalTarget) return null;

  return createPortal(
    <div
      ref={overlayRef}
      className="image-lightbox-overlay"
      data-modal-overlay="true"
      role="dialog"
      aria-modal="true"
      onClick={handleOverlayClick}
    >
      <button type="button" className="image-lightbox-close" onClick={onClose} aria-label={t('common.close')}>
        <X size={20} />
      </button>
      <img
        className="image-lightbox-img"
        src={src}
        alt=""
        style={{
          transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
          cursor: scale > 1 ? (isPointerDragging ? 'grabbing' : 'grab') : 'default',
        }}
        draggable={false}
        onDoubleClick={handleImageDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
      />
      <div className="image-lightbox-hint" role="status" aria-live="polite">
        {t('item.imageLightboxHint')}
      </div>
    </div>,
    portalTarget,
  );
}

export default ImageLightbox;
