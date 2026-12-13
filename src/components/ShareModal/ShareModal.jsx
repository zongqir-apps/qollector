import { useTranslation } from 'react-i18next';
import { Share2, Copy, Check, RefreshCw, X, ShieldCheck, Upload, Mail } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../store/useAppStore';
import { sendClipboardItemViaEmail } from '../../services/emailRelayService';
import useIsMounted from '../hooks/useIsMounted';
import useModalLayer from '../hooks/useModalLayer';
import './ShareModal.css';

function ShareModal({
  item, shareResult, shareLoading, shareError,
  pendingConfirm,
  onClose, onRetry, onConfirmUpload,
}) {
  const { t } = useTranslation();
  const [linkCopied, setLinkCopied] = useState(false);
  const emailRelayEnabled = useAppStore((s) => s.emailRelayEnabled);
  const emailRelayConfig = useAppStore((s) => s.emailRelayConfig);
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailSentResult, setEmailSentResult] = useState(null);
  const copyTimerRef = useRef(null);
  const dialogRef = useRef(null);
  const mountedRef = useIsMounted();

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  // Allow dismissing even during shareLoading so stalled uploads can be aborted via onClose -> closeShareModal().
  // Only block dismissal while an email relay send is actively in flight.
  useModalLayer({
    isOpen: true,
    containerRef: dialogRef,
    onDismiss: () => onClose?.(),
    canDismiss: !isSendingEmail,
    autoFocus: true,
    priority: 10,
  });

  const handleSendViaEmail = async () => {
    if (!item?.id || isSendingEmail) return;
    setIsSendingEmail(true);
    setEmailSentResult(null);
    try {
      const res = await sendClipboardItemViaEmail({ itemId: item.id });
      if (!mountedRef.current) return;
      setEmailSentResult({
        success: true,
        message: t('item.sentToEmailToast', { email: res || emailRelayConfig?.from_address || '' }),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setEmailSentResult({
        success: false,
        message: t('item.sendEmailFailed', { error: String(err) }),
      });
    } finally {
      if (mountedRef.current) {
        setIsSendingEmail(false);
      }
    }
  };

  const handleCopyLink = async () => {
    if (!shareResult?.url) return;
    try {
      await invoke('copy_plain_text', { text: shareResult.url });
      if (!mountedRef.current) return;
      setLinkCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setLinkCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch (err) {
      console.error('copy link failed:', err);
    }
  };

  const canDismissByBackdrop = !shareLoading && !pendingConfirm && !isSendingEmail;

  const handleOverlayClick = () => {
    if (!canDismissByBackdrop) return;
    onClose?.();
  };

  return (
    <div className="share-modal-overlay" data-modal-overlay="true" onClick={handleOverlayClick}>
      <div
        ref={dialogRef}
        className="share-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('share.title')}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="share-modal-header">
          <Share2 size={16} />
          <span>{t('share.title')}</span>
          <button
            type="button"
            className="share-close-btn"
            onClick={onClose}
            disabled={isSendingEmail}
            aria-label={shareLoading ? t('share.cancelUpload') : t('common.close')}
            title={shareLoading ? t('share.cancelUpload') : t('common.close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="share-modal-body">
          {shareLoading && (
            <div className="share-loading">
              <div className="share-spinner" />
              <span>{t('share.processing')}</span>
              <button type="button" className="share-cancel-btn" onClick={onClose}>
                {t('share.cancelUpload')}
              </button>
            </div>
          )}

          {pendingConfirm && !shareLoading && (
            <div className="share-confirm">
              <div className="share-confirm-warning">
                <ShieldCheck size={20} className="share-shield-icon" />
                <span>{t('share.privacyWarning')}</span>
              </div>
              <p className="share-confirm-detail">{t('share.privacyDetail')}</p>

              {shareError && (
                <div className="share-error share-error-inline" role="alert">
                  <span>{t('share.failedWithReason', { error: shareError })}</span>
                </div>
              )}

              <button type="button" className="share-confirm-btn" onClick={onConfirmUpload}>
                <Upload size={14} />
                {t('share.confirmUpload')}
              </button>
            </div>
          )}

          {shareError && !pendingConfirm && !shareLoading && (
            <div className="share-error" role="alert">
              <span>{t('share.failedWithReason', { error: shareError })}</span>
              <button type="button" className="share-retry-btn" onClick={onRetry}>
                <RefreshCw size={14} />
                {t('share.retry')}
              </button>
            </div>
          )}

          {shareResult && (
            <div className="share-result">
              <div className="share-qr-container">
                <img src={shareResult.qr_code} alt={t('share.title')} className="share-qr-image" />
              </div>
              <div className="share-info">
                {shareResult.method === 'LocalQr' ? (
                  <>
                    <span className="share-method-badge local">{t('share.localQrReady')}</span>
                    <span className="share-hint">{t('share.localQrHint')}</span>
                  </>
                ) : (
                  <>
                    <span className="share-method-badge cloud">{t('share.uploadSuccess')}</span>
                    <span className="share-hint">{t('share.cloudHint')}</span>
                  </>
                )}
              </div>
              {shareResult.url && (
                <button type="button" className="share-copy-link-btn" onClick={handleCopyLink}>
                  {linkCopied ? <Check size={14} /> : <Copy size={14} />}
                  {linkCopied ? t('share.copied') : t('share.copyLink')}
                </button>
              )}
            </div>
          )}

          {emailRelayEnabled && emailRelayConfig?.from_address && !shareLoading && (
            <div className="share-email-section">
              <div className="share-email-divider">
                <span>{t('share.orSendViaEmail')}</span>
              </div>
              <button
                type="button"
                className={`share-email-btn ${isSendingEmail ? 'loading' : ''}`}
                onClick={handleSendViaEmail}
                disabled={isSendingEmail}
              >
                <Mail size={14} />
                <span>{isSendingEmail ? t('item.sendingEmail') : t('share.sendToMyEmail', { email: emailRelayConfig.from_address })}</span>
              </button>
              {emailSentResult && (
                <div className={`share-email-result ${emailSentResult.success ? 'success' : 'error'}`} role="status">
                  {emailSentResult.message}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ShareModal;
