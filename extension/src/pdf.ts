import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
// Vite will emit a URL for the worker asset that pdf.js can load
// The path below works with pdfjs-dist v4.x
// If build fails, try "pdfjs-dist/build/pdf.worker.mjs?url" instead.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl as unknown as string;

const MAX_PDF_PAGES = 8;
const MAX_PDF_CHARS = 12000;

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export async function extractPdfTextFromArrayBuffer(
  data: ArrayBuffer
): Promise<string> {
  const loadingTask = getDocument({ data });
  const pdf: PDFDocumentProxy = await loadingTask.promise;

  const totalPages = Math.min(pdf.numPages, MAX_PDF_PAGES);
  let out = "";

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const pageText = (tc.items as any[])
      .map((item) => (item && typeof item.str === "string" ? item.str : ""))
      .join(" ");
    out += normalizeWhitespace(pageText) + "\n\n";
    if (out.length >= MAX_PDF_CHARS) break;
  }

  return out.slice(0, MAX_PDF_CHARS).trim();
}

export async function extractPdfTextFromUrl(url: string): Promise<string> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch PDF: ${resp.status}`);
  }
  const buf = await resp.arrayBuffer();
  return await extractPdfTextFromArrayBuffer(buf);
}

export async function extractPdfContextAroundAnchor(
  url: string,
  anchorRaw: string,
  targetLen = 5000,
  windowPages = 2
): Promise<string | null> {
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const buf = await resp.arrayBuffer();

  const loadingTask = getDocument({ data: buf });
  const pdf: PDFDocumentProxy = await loadingTask.promise;

  const normalize = (t: string) => t.replace(/\s+/g, " ").trim();
  const normAnchor = normalize(anchorRaw);
  if (!normAnchor) return null;

  // Prepare anchor candidates (truncate progressively to improve match odds)
  const candidates: string[] = [normAnchor];
  const cap = Math.min(normAnchor.length, 400);
  if (cap < normAnchor.length) candidates.push(normAnchor.slice(0, cap));
  [200, 120, 80, 60, 40].forEach((n) => {
    if (normAnchor.length > n) candidates.push(normAnchor.slice(0, n));
  });

  // Page normalized cache
  const pageNorm: Record<number, string> = {};
  const getPageNorm = async (i: number): Promise<string> => {
    if (pageNorm[i]) return pageNorm[i];
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const pageText = (tc.items as any[])
      .map((item) => (item && typeof item.str === "string" ? item.str : ""))
      .join(" ");
    const norm = normalize(pageText);
    pageNorm[i] = norm;
    return norm;
  };

  for (let i = 1; i <= pdf.numPages; i++) {
    const normPage = await getPageNorm(i);
    let found = -1;
    let usedLen = 0;
    for (const cand of candidates) {
      if (!cand) continue;
      found = normPage.indexOf(cand);
      if (found !== -1) {
        usedLen = cand.length;
        break;
      }
    }
    if (found === -1) continue;

    // Build a window of pages around the hit
    const start = Math.max(1, i - windowPages);
    const end = Math.min(pdf.numPages, i + windowPages);
    let combined = "";
    for (let p = start; p <= end; p++) {
      combined += (await getPageNorm(p)) + "\n\n";
      if (combined.length >= targetLen * 2) break;
    }

    // Position within combined
    let pos = -1;
    for (const cand of candidates) {
      if (!cand) continue;
      pos = combined.indexOf(cand);
      if (pos !== -1) break;
    }
    if (pos === -1) {
      // Fallback: return start of combined
      return combined.slice(0, targetLen).trim();
    }

    const pre = Math.max(0, pos - Math.floor((targetLen - usedLen) / 2));
    const slice = combined.slice(pre, pre + targetLen);
    return slice.trim();
  }

  return null;
}

export function tryGetViewerPdfUrl(tabUrl: string): string | null {
  // Chrome PDF Viewer extension id
  const VIEWER_PREFIX = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
  if (!tabUrl.startsWith(VIEWER_PREFIX)) return null;
  try {
    const u = new URL(tabUrl);
    const fileParam = u.searchParams.get("file");
    if (!fileParam) return null;
    return decodeURIComponent(fileParam);
  } catch {
    return null;
  }
}

export function isPdfUrl(url: string): boolean {
  return (
    url.toLowerCase().endsWith(".pdf") ||
    url.startsWith("file://") ||
    url.includes(".pdf?")
  );
}


