import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

function PdfPreview({ src }) {
  const { t } = useTranslation();
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [renderStatus, setRenderStatus] = useState({ src: null, error: false });
  const loading = renderStatus.src !== src;
  const error = renderStatus.src === src ? renderStatus.error : false;

  useEffect(() => {
    let cancelled = false;
    let pdfDoc = null;
    let loadingTask = null;
    let renderTask = null;

    (async () => {
      try {
        const pdfjsLib = await import('pdfjs-dist');
        if (cancelled) return;
        pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.mjs',
          import.meta.url,
        ).toString();

        loadingTask = pdfjsLib.getDocument(src);
        pdfDoc = await loadingTask.promise;
        if (cancelled) {
          void pdfDoc.destroy();
          return;
        }

        const page = await pdfDoc.getPage(1);
        if (cancelled) {
          void pdfDoc.destroy();
          return;
        }

        const canvas = canvasRef.current;
        if (!canvas) {
          void pdfDoc.destroy();
          return;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          void pdfDoc.destroy();
          return;
        }

        const containerWidth = containerRef.current?.clientWidth || 0;
        const desiredCssWidth = containerWidth > 0 ? Math.min(480, Math.max(220, containerWidth - 16)) : 400;
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const unscaledViewport = page.getViewport({ scale: 1 });
        const cssScale = desiredCssWidth / unscaledViewport.width;
        const cssViewport = page.getViewport({ scale: cssScale });
        const renderViewport = page.getViewport({ scale: cssScale * dpr });

        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;
        canvas.style.maxWidth = '100%';

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport: renderViewport,
        });
        await renderTask.promise;

        // Release PDF document & worker memory immediately after first-page rasterization.
        const docToDestroy = pdfDoc;
        pdfDoc = null;
        if (docToDestroy) {
          void docToDestroy.destroy().catch(() => {});
        }

        if (!cancelled) {
          setRenderStatus({ src, error: false });
        }
      } catch {
        if (!cancelled) {
          setRenderStatus({ src, error: true });
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {}
      try {
        void loadingTask?.destroy?.();
      } catch {}
      if (pdfDoc) {
        try {
          void pdfDoc.destroy();
        } catch {}
      }
    };
  }, [src]);

  if (error) {
    return <div className="file-preview-error">{t('filePreview.pdfLoadFailed')}</div>;
  }

  return (
    <div ref={containerRef} className="file-preview-pdf">
      <canvas ref={canvasRef} style={{ display: loading ? 'none' : 'block' }} />
      {loading && <div className="file-preview-loading">{t('filePreview.loading')}</div>}
      {!loading && <div className="file-preview-pdf-hint">{t('filePreview.pdfFirstPage')}</div>}
    </div>
  );
}

export default PdfPreview;
