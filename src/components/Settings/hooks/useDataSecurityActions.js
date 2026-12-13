import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';

export default function useDataSecurityActions({ t, onConfigChange }) {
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
      setExportResult({ success: true, message: t('export.exportSuccess', { path }) });
    } catch (error) {
      if (error === 'CANCELLED') {
        setExportResult({ success: false, message: t('export.cancelled') });
      } else {
        setExportResult({ success: false, message: t('export.exportFailed', { error }) });
      }
    } finally {
      setExporting(false);
    }
  }, [exportConfirmPassword, exportEncrypt, exportIncludeImages, exportPassword, exporting, t]);

  const handleImport = useCallback(async (pwd, path) => {
    if (importing) return;
    setExportResult(null);
    setImporting(true);
    setImportResult(null);
    try {
      const result = await invoke('import_data', { password: pwd || null, filePath: path || null });
      setImportResult({
        success: true,
        message: t('export.importSuccess', { imported: result.imported, skipped: result.skipped }),
      });
      setImportNeedPassword(false);
      setImportPassword('');
      setImportFilePath(null);
      await useAppStore.getState().loadItems();
      if (onConfigChange) onConfigChange();
    } catch (error) {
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
      setImporting(false);
    }
  }, [importing, onConfigChange, t]);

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
      setClearDataResult({ success: true, message: t('export.clearSuccess') });
      setClearDataConfirm(false);
      if (onConfigChange) onConfigChange();
    } catch (error) {
      setClearDataResult({ success: false, message: t('export.clearFailed', { error }) });
    } finally {
      setClearing(false);
    }
  }, [clearDataConfirm, clearing, onConfigChange, t]);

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
