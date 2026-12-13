import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';
import useIsMounted from '../../hooks/useIsMounted';

export default function useDataSecurityActions({ t, onConfigChange }) {
  const mountedRef = useIsMounted();
  const [lockHasPassword, setLockHasPassword] = useState(false);
  const [lockOldPassword, setLockOldPassword] = useState('');
  const [lockNewPassword, setLockNewPassword] = useState('');
  const [lockConfirmPassword, setLockConfirmPassword] = useState('');
  const [lockError, setLockError] = useState('');
  const [lockSuccess, setLockSuccess] = useState('');
  const [exportIncludeImages, setExportIncludeImages] = useState(false);
  const [exportEncrypt, setExportEncrypt] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportConfirmPassword, setExportConfirmPassword] = useState('');
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exportResult, setExportResult] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [importNeedPassword, setImportNeedPassword] = useState(false);
  const [importPassword, setImportPassword] = useState('');
  const [importFilePath, setImportFilePath] = useState(null);
  const [clearDataConfirm, setClearDataConfirm] = useState(false);
  const [clearDataResult, setClearDataResult] = useState(null);
  const [clearing, setClearing] = useState(false);

  const handleExport = useCallback(async () => {
    if (exporting) return;
    setImportResult(null);
    if (exportEncrypt) {
      if (!exportPassword) {
        setExportResult({ success: false, message: t('export.passwordRequired') });
        return;
      }
      if (exportPassword !== exportConfirmPassword) {
        setExportResult({ success: false, message: t('export.passwordMismatch') });
        return;
      }
    }
    setExporting(true);
    setExportResult(null);
    try {
      const path = await invoke('export_data', {
        includeImages: exportIncludeImages,
        password: exportEncrypt ? exportPassword : null,
      });
      if (!mountedRef.current) return;
      setExportPassword('');
      setExportConfirmPassword('');
      setExportResult({ success: true, message: t('export.exportSuccess', { path }) });
    } catch (error) {
      if (!mountedRef.current) return;
      if (error === 'CANCELLED') {
        setExportResult({ success: false, message: t('export.cancelled') });
      } else {
        setExportResult({ success: false, message: t('export.exportFailed', { error }) });
      }
    } finally {
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  }, [exportConfirmPassword, exportEncrypt, exportIncludeImages, exportPassword, exporting, mountedRef, t]);

  const handleImport = useCallback(async (pwd, path) => {
    if (importing) return;
    setExportResult(null);
    setImporting(true);
    setImportResult(null);
    try {
      const result = await invoke('import_data', { password: pwd || null, filePath: path || null });
      await useAppStore.getState().loadItems();
      if (onConfigChange) onConfigChange();
      if (!mountedRef.current) return;
      setImportResult({
        success: true,
        message: t('export.importSuccess', { imported: result.imported, skipped: result.skipped }),
      });
      setImportNeedPassword(false);
      setImportPassword('');
      setImportFilePath(null);
    } catch (error) {
      if (!mountedRef.current) return;
      if (typeof error === 'string' && error.startsWith('ENCRYPTED:')) {
        const encPath = error.substring('ENCRYPTED:'.length);
        setImportNeedPassword(true);
        setImportFilePath(encPath);
        setImportResult({ success: false, message: t('export.importNeedPassword') });
      } else if (error === 'CANCELLED') {
        setImportResult({ success: false, message: t('export.cancelled') });
      } else {
        setImportResult({ success: false, message: t('export.importFailed', { error }) });
      }
    } finally {
      if (mountedRef.current) {
        setImporting(false);
      }
    }
  }, [importing, mountedRef, onConfigChange, t]);

  const handleClearAllData = useCallback(async () => {
    if (clearing) return;
    if (!clearDataConfirm) {
      setClearDataConfirm(true);
      return;
    }

    setClearing(true);
    setClearDataResult(null);
    try {
      await invoke('clear_all_data');
      useAppStore.getState().resetClipboardDataState();
      if (onConfigChange) onConfigChange();
      if (!mountedRef.current) return;
      setClearDataResult({ success: true, message: t('export.clearSuccess') });
      setClearDataConfirm(false);
    } catch (error) {
      if (!mountedRef.current) return;
      setClearDataResult({ success: false, message: t('export.clearFailed', { error }) });
    } finally {
      if (mountedRef.current) {
        setClearing(false);
      }
    }
  }, [clearDataConfirm, clearing, mountedRef, onConfigChange, t]);

  return {
    lockHasPassword,
    setLockHasPassword,
    lockOldPassword,
    setLockOldPassword,
    lockNewPassword,
    setLockNewPassword,
    lockConfirmPassword,
    setLockConfirmPassword,
    lockError,
    setLockError,
    lockSuccess,
    setLockSuccess,
    exportIncludeImages,
    setExportIncludeImages,
    exportEncrypt,
    setExportEncrypt,
    exportPassword,
    setExportPassword,
    exportConfirmPassword,
    setExportConfirmPassword,
    exporting,
    importing,
    exportResult,
    importResult,
    setImportResult,
    importNeedPassword,
    setImportNeedPassword,
    importPassword,
    setImportPassword,
    importFilePath,
    setImportFilePath,
    clearDataConfirm,
    setClearDataConfirm,
    clearDataResult,
    setClearDataResult,
    clearing,
    handleExport,
    handleImport,
    handleClearAllData,
  };
}
