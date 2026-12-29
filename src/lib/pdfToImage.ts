import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPageImage {
  blob: Blob;
  pageCount: number;
  width: number;
  height: number;
}

/**
 * Renders page 1 of a generated PDF File into a crisp white-background PNG Blob
 * so operators can paste the actual invoice/report straight into WhatsApp Web with Ctrl+V.
 */
export async function renderPdfFirstPageToPngBlob(
  pdfFile: File,
  scale = 2.0
): Promise<RenderedPdfPageImage> {
  const buffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdfDoc = await loadingTask.promise;

  try {
    const page = await pdfDoc.getPage(1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create image preview canvas.');
    }

    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    // Fill pure white background so transparent PDFs stay crisp on WhatsApp dark mode
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Failed to encode PDF image preview.'));
        },
        'image/png',
        0.95
      );
    });

    return {
      blob,
      pageCount: pdfDoc.numPages,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    await loadingTask.destroy();
  }
}
