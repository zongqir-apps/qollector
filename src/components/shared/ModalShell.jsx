import { Component, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getOverlayPortalTarget } from '../../utils/domHelpers';
import useModalLayer from '../hooks/useModalLayer';

/**
 * Dismissible ErrorBoundary for lazy-loaded modals so a chunk or runtime error
 * inside a secondary dialog never bricks the main clipboard workspace.
 */
export class ModalErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || String(error || 'Unknown error'),
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ModalErrorBoundary]', error, errorInfo);
  }

  handleDismiss = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onClose?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="modal-shell-overlay modal-error-overlay"
          data-modal-overlay="true"
          onClick={this.handleDismiss}
        >
          <div
            className="modal-error-dialog"
            role="alertdialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="modal-error-message">{this.state.message}</p>
            <button
              type="button"
              className="modal-error-close-btn"
              onClick={this.handleDismiss}
            >
              {this.props.closeLabel || 'Close'}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Shared accessible modal chrome with unified LIFO Escape, focus trapping,
 * backdrop click guard, and optional portal mounting.
 * @param {{
 *   isOpen?: boolean,
 *   onClose?: () => void,
 *   canDismiss?: boolean | (() => boolean),
 *   canDismissByBackdrop?: boolean,
 *   priority?: number,
 *   portal?: boolean,
 *   overlayClassName?: string,
 *   dialogClassName?: string,
 *   dialogRole?: string,
 *   ariaLabel?: string,
 *   ariaLabelledBy?: string,
 *   autoFocus?: boolean,
 *   initialFocusRef?: { current: HTMLElement | null } | null,
 *   dialogRef?: { current: HTMLDivElement | null } | null,
 *   overlayRef?: { current: HTMLDivElement | null } | null,
 *   dialogStyle?: Record<string, any>,
 *   onDialogKeyDown?: (event: any) => void,
 *   children?: any,
 * }} props
 */
export function ModalShell({
  isOpen = true,
  onClose = undefined,
  canDismiss = true,
  canDismissByBackdrop = undefined,
  priority = 0,
  portal = false,
  overlayClassName = '',
  dialogClassName = '',
  dialogRole = 'dialog',
  ariaLabel = undefined,
  ariaLabelledBy = undefined,
  autoFocus = true,
  initialFocusRef = null,
  dialogRef: externalDialogRef = null,
  overlayRef = null,
  dialogStyle = undefined,
  onDialogKeyDown = undefined,
  children = null,
}) {
  const internalDialogRef = useRef(null);
  const dialogRef = externalDialogRef || internalDialogRef;

  useModalLayer({
    isOpen,
    containerRef: dialogRef,
    onDismiss: onClose,
    canDismiss,
    initialFocusRef,
    autoFocus,
    priority,
  });

  if (!isOpen) return null;

  const backdropDismissible = canDismissByBackdrop === undefined
    ? (typeof canDismiss === 'function' ? canDismiss() : canDismiss !== false)
    : Boolean(canDismissByBackdrop);

  const content = (
    <div
      ref={overlayRef}
      className={overlayClassName}
      data-modal-overlay="true"
      onClick={() => {
        if (backdropDismissible) {
          onClose?.();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={dialogClassName}
        role={dialogRole}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        style={dialogStyle}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        {children}
      </div>
    </div>
  );

  if (portal) {
    const portalTarget = getOverlayPortalTarget();
    if (!portalTarget) return null;
    return createPortal(content, portalTarget);
  }

  return content;
}

export default ModalShell;
