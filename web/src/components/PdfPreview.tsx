import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

interface PdfPreviewProps {
  file: Blob | null;
  isUpdating?: boolean;
  scrollToSignature?: boolean;
}

/** Crisp page-by-page PDF canvas renderer with automatic width scaling and 2x DPI sharpness. */
export function PdfPreview({
  file,
  isUpdating = false,
  scrollToSignature = false,
}: PdfPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pages, setPages] = useState<HTMLCanvasElement[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const measure = () => setWidth(Math.max(260, Math.min(760, Math.floor(el.clientWidth))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!file || width <= 0) return undefined;
    let cancelled = false;
    let pdfDoc: pdfjs.PDFDocumentProxy | null = null;

    setLoading(true);
    setError(null);

    (async () => {
      try {
        const buffer = await file.arrayBuffer();
        if (cancelled) return;
        const task = pdfjs.getDocument({ data: buffer });
        pdfDoc = await task.promise;
        if (cancelled) return;

        const dpr = Math.max(2, window.devicePixelRatio || 1);
        const rendered: HTMLCanvasElement[] = [];

        for (let num = 1; num <= pdfDoc.numPages; num += 1) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(num);
          const unscaled = page.getViewport({ scale: 1 });
          const scale = width / unscaled.width;
          const viewport = page.getViewport({ scale: scale * dpr });

          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(unscaled.width * scale)}px`;
          canvas.style.height = `${Math.floor(unscaled.height * scale)}px`;

          const ctx = canvas.getContext("2d");
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport }).promise;
          }
          rendered.push(canvas);
        }

        if (!cancelled) {
          setPages(rendered);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to render PDF preview");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      void pdfDoc?.destroy();
    };
  }, [file, width]);

  return (
    <div className="pdf-scroll">
      {(isUpdating || loading) && <div className="pdf-updating-bar" />}
      <div
        ref={containerRef}
        className="pdf-pages"
        style={{ opacity: isUpdating ? 0.58 : 1, transition: "opacity 0.18s" }}
      >
        {error && <div className="alert alert-danger">{error}</div>}
        {!error && pages.length === 0 && (
          <div style={{ display: "grid", placeItems: "center", padding: "64px 0", gap: 12 }}>
            <div className="spinner" />
            <span className="muted">Rendering preview…</span>
          </div>
        )}
        {pages.map((canvas, idx) => {
          const isSignaturePage = scrollToSignature && idx === Math.max(0, pages.length - 2);
          return (
            <PdfSheet
              key={`${idx}-${canvas.width}-${canvas.height}`}
              canvas={canvas}
              scrollIntoView={isSignaturePage}
            />
          );
        })}
      </div>
    </div>
  );
}

function PdfSheet({
  canvas,
  scrollIntoView,
}: {
  canvas: HTMLCanvasElement;
  scrollIntoView: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.replaceChildren(canvas);
    if (scrollIntoView) {
      host.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [canvas, scrollIntoView]);

  return <div ref={hostRef} className="pdf-page-sheet" />;
}
