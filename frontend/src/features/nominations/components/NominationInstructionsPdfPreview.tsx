import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Center, Group, Loader, Stack, Text } from '@mantine/core';
import { useResizeObserver } from '@mantine/hooks';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Worker code ships with this application, never a third-party CDN.
// Existing browsers may cache the former octet-stream response for this hashed
// asset. A new URL also refreshes its MIME metadata after the server correction.
GlobalWorkerOptions.workerSrc = `${workerUrl}?module=20261130`;

export default function NominationInstructionsPdfPreview({ document }: { document: Blob }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState(false);
  const [rendering, setRendering] = useState(true);
  const [containerRef, rect] = useResizeObserver();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    containerRef.current?.scrollTo({ top: 0, left: 0 });
  }, [containerRef, document, pageNumber]);

  useEffect(() => {
    let active = true;
    let task: ReturnType<typeof getDocument> | undefined;
    setPdf(null);
    setPageNumber(1);
    setError(false);
    setRendering(true);
    void document
      .arrayBuffer()
      .then((bytes) => {
        if (!active) return;
        task = getDocument({ data: new Uint8Array(bytes) });
        return task.promise;
      })
      .then((loaded) => {
        if (active && loaded) setPdf(loaded);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [document]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdf || !canvas || rect.width === 0) return;
    let active = true;
    let renderTask:
      | ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>
      | undefined;
    setRendering(true);
    setError(false);
    void pdf
      .getPage(pageNumber)
      .then((page) => {
        if (!active) return;
        const viewport = page.getViewport({ scale: 1 });
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const scaled = page.getViewport({
          scale: (Math.min(rect.width, 1100) / viewport.width) * pixelRatio,
        });
        const renderCanvas = window.document.createElement('canvas');
        renderCanvas.width = Math.ceil(scaled.width);
        renderCanvas.height = Math.ceil(scaled.height);
        const context = renderCanvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable');
        renderTask = page.render({
          canvas: renderCanvas,
          canvasContext: context,
          viewport: scaled,
        });
        return renderTask.promise.then(() => {
          if (!active) return;
          canvas.width = renderCanvas.width;
          canvas.height = renderCanvas.height;
          canvas.getContext('2d')?.drawImage(renderCanvas, 0, 0);
        });
      })
      .then(() => {
        if (active) setRendering(false);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, rect.width]);

  return (
    <Stack gap="sm">
      {pdf && (
        <Group justify="space-between" wrap="nowrap">
          <Button
            size="xs"
            variant="default"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((value) => value - 1)}
          >
            Previous page
          </Button>
          <Text size="sm" aria-live="polite">
            Page {pageNumber} of {pdf.numPages}
          </Text>
          <Button
            size="xs"
            variant="default"
            disabled={pageNumber >= pdf.numPages}
            onClick={() => setPageNumber((value) => value + 1)}
          >
            Next page
          </Button>
        </Group>
      )}
      <div
        ref={containerRef}
        role="region"
        aria-label="Instruction document preview"
        aria-busy={rendering && !error}
        tabIndex={0}
        style={{
          position: 'relative',
          width: '100%',
          minHeight: 160,
          maxHeight: 'max(160px, calc(100dvh - 240px))',
          overflow: 'auto',
          scrollbarGutter: 'stable',
        }}
      >
        {error && (
          <Alert color="red" style={{ position: 'absolute', inset: '0 0 auto', zIndex: 1 }}>
            This PDF could not be displayed. Close the preview and download the Word document.
          </Alert>
        )}
        {!error && rendering && (
          <Center style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 1 }}>
            <Loader size="sm" aria-label="Rendering document page" />
          </Center>
        )}
        <canvas
          ref={canvasRef}
          aria-label={`Instruction document page ${pageNumber}`}
          role="img"
          style={{
            // Retain the page box while repainting. Removing it makes classic
            // scrollbars disappear, changing the observed width and scheduling
            // another repaint indefinitely on browsers with non-overlay bars.
            display: 'block',
            visibility: error || rendering ? 'hidden' : 'visible',
            width: '100%',
            maxWidth: 1100,
            height: 'auto',
            marginInline: 'auto',
          }}
        />
      </div>
    </Stack>
  );
}
