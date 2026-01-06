import { extractPdfTextFromUrl, tryGetViewerPdfUrl, isPdfUrl, extractPdfContextAroundAnchor } from "./pdf";
import { marked } from "marked";
import DOMPurify from "dompurify";
type ChatRole = "user" | "assistant";
type ChatMessage = { role: ChatRole; content: string; loading?: boolean };
type ContentType = "chat" | "article" | "code";
type ExtractedContext = {
  selectedText: string;
  contextText: string;
  contentType: ContentType;
  pageUrl?: string;
};
type YouTubeDetails = {
  url: string;
  title: string;
  channel: string;
  description: string;
  comments: string[];
} | null;

const API_BASE =
  location.hostname === "localhost"
    ? "http://localhost:8787"
    : "https://smallgpt-backend.talhaansari1606.workers.dev";


const BACKEND_URL = `${API_BASE}/chat/stream`;

const messagesEl = document.getElementById("messages") as HTMLDivElement;
const inputEl = document.getElementById("input") as HTMLTextAreaElement;
const sendBtn = document.getElementById("send") as HTMLButtonElement;
const contextPanel = document.getElementById("contextPanel") as HTMLDetailsElement;
const ctxSummary = document.getElementById("ctxSummary") as HTMLElement;
const ctxType = document.getElementById("ctxType") as HTMLSpanElement;
const ctxUrl = document.getElementById("ctxUrl") as HTMLSpanElement;
const ctxSelected = document.getElementById("ctxSelected") as HTMLPreElement;
const ctxText = document.getElementById("ctxText") as HTMLPreElement;
const useClipboardBtn = document.getElementById("useClipboard") as HTMLButtonElement | null;
const refreshContextBtn = document.getElementById("refreshContext") as HTMLButtonElement | null;
const pdfHint = document.getElementById("pdfHint") as HTMLDivElement | null;
const bannerClipboard = document.getElementById("bannerClipboard") as HTMLButtonElement | null;
const actionClipboard = document.getElementById("actionClipboard") as HTMLButtonElement | null;
const actionExplain = document.getElementById("actionExplain") as HTMLButtonElement | null;
const actionSummarize = document.getElementById("actionSummarize") as HTMLButtonElement | null;
const ctxChips = document.getElementById("ctxChips") as HTMLDivElement | null;
const toastEl = document.getElementById("toast") as HTMLDivElement | null;
const themeToggleBtn = document.getElementById("themeToggle") as HTMLButtonElement | null;
const themeIcon = document.getElementById("themeIcon") as HTMLSpanElement | null;

const chatHistory: ChatMessage[] = [];
let pageContext: ExtractedContext | null = null;
let pdfFullText: string | null = null; // cache of extracted PDF text (up to 12k)
let appliedYouTubeBlock = false;
let lastAssistantMdEl: HTMLDivElement | null = null;
let streamUpdateTimer: number | null = null;
let autoScrollEnabled = true;

function isNearBottom(): boolean {
  const threshold = 40;
  return messagesEl.scrollHeight - (messagesEl.scrollTop + messagesEl.clientHeight) < threshold;
}

function scrollToBottom(): void {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function normalizeForMarkdown(input: string): string {
  if (!input) return "";
  // Normalize newlines
  let s = input.replace(/\r\n?/g, "\n");
  // Convert literal "\n" sequences into real newlines
  s = s.replace(/\\n/g, "\n");
  // Collapse 3+ consecutive newlines to max 2
  s = s.replace(/\n{3,}/g, "\n\n");
  // Trim trailing spaces before line breaks
  s = s.replace(/[ \t]+\n/g, "\n");
  return s;
}

function renderMessages() {
  messagesEl.innerHTML = "";
  for (let i = 0; i < chatHistory.length; i++) {
    const m = chatHistory[i];
    const wrap = document.createElement("div");
    wrap.className = "msg-wrap";
    const div = document.createElement("div");
    div.className = `msg ${m.role}`;
    if (m.role === "assistant" && m.loading && (!m.content || m.content.length === 0)) {
      // Skeleton placeholder while waiting for first stream chunk
      const l1 = document.createElement("div");
      l1.className = "skeleton-line";
      l1.style.width = "78%";
      const l2 = document.createElement("div");
      l2.className = "skeleton-line";
      l2.style.width = "61%";
      const l3 = document.createElement("div");
      l3.className = "skeleton-line";
      l3.style.width = "86%";
      div.appendChild(l1);
      div.appendChild(l2);
      div.appendChild(l3);
    } else {
      if (m.role === "assistant") {
        const md = document.createElement("div");
        md.className = "md";
        try {
          marked.setOptions({ breaks: true, gfm: true });
          const html = marked.parse(normalizeForMarkdown(m.content || ""));
          md.innerHTML = DOMPurify.sanitize(html as string);
        } catch {
          // Fallback to plain text
          md.textContent = m.content;
        }
        div.appendChild(md);
      } else {
        div.textContent = m.content;
      }
    }
    wrap.appendChild(div);

    if (m.role === "assistant" && !m.loading) {
      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const copyBtn = document.createElement("button");
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(m.content); } catch {}
      });
      const regenBtn = document.createElement("button");
      regenBtn.textContent = "Regenerate";
      regenBtn.addEventListener("click", async () => {
        // Find last user message before this assistant
        let prevUser: string | null = null;
        for (let j = i - 1; j >= 0; j--) {
          if (chatHistory[j].role === "user") { prevUser = chatHistory[j].content; break; }
        }
        if (prevUser) {
          // Remove this assistant message and resend
          chatHistory.splice(i, 1);
          renderMessages();
          await sendMessage(prevUser);
        }
      });
      actions.appendChild(copyBtn);
      actions.appendChild(regenBtn);
      wrap.appendChild(actions);
    }
    messagesEl.appendChild(wrap);
  }
  if (autoScrollEnabled) {
    scrollToBottom();
  }
}

function renderContextPanel() {
  if (!contextPanel || !ctxSummary || !ctxType || !ctxUrl || !ctxSelected || !ctxText) return;
  if (!pageContext) {
    contextPanel.classList.add("hidden");
    return;
  }
  contextPanel.classList.remove("hidden");
  contextPanel.open = true;
  const selLen = pageContext.selectedText?.length || 0;
  const ctxLen = pageContext.contextText?.length || 0;
  let host = "-";
  try {
    if (pageContext.pageUrl) host = new URL(pageContext.pageUrl).host;
  } catch {
    host = pageContext.pageUrl || "-";
  }
  (ctxSummary as HTMLElement).textContent =
    `Context • ${pageContext.contentType} • sel ${selLen} chars • ctx ${ctxLen} chars • ${host}`;
  ctxType.textContent = pageContext.contentType;
  ctxUrl.textContent = pageContext.pageUrl || "-";
  ctxSelected.textContent = pageContext.selectedText || "";
  ctxText.textContent = pageContext.contextText || "";

  // Chips
  if (ctxChips) {
    const chips: string[] = [];
    if (pageContext.pageUrl && (pageContext.pageUrl.startsWith("file://") || pageContext.pageUrl.toLowerCase().endsWith(".pdf"))) {
      chips.push("PDF");
    }
    if (pageContext.selectedText) chips.push("Selection");
    // very light signal for YouTube
    if (pageContext.pageUrl && pageContext.pageUrl.includes("youtube.com/watch")) chips.push("YouTube");
    ctxChips.innerHTML = chips.map((c) => `<span class="chip">${c}</span>`).join("");
  }
}

function getActiveTabId(): Promise<number | null> {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      resolve(tab?.id ?? null);
    });
  });
}

async function refreshPageContext(): Promise<ExtractedContext | null> {
  const tabId = await getActiveTabId();
  if (!tabId) return null;
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(
        tabId,
        { type: "EXTRACT_SELECTION_CONTEXT" },
        (response) => {
          if (chrome.runtime.lastError) {
            // If content script isn't reachable (e.g., PDF viewer),
            // fall back to PDF detection path
            // We'll resolve null here; caller may try PDF flow
            resolve(null);
            return;
          }
          if (response && response.selectedText && response.contextText) {
            resolve(response as ExtractedContext);
          } else {
            resolve(null);
          }
        }
      );
    } catch {
      resolve(null);
    }
  });
}

async function maybeExtractPdfContext(): Promise<ExtractedContext | null> {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, async ([tab]) => {
      try {
        const tabUrl = tab?.url || "";
        let pdfUrl: string | null = null;
        const viewerFile = tryGetViewerPdfUrl(tabUrl);
        if (viewerFile) {
          pdfUrl = viewerFile;
        } else if (isPdfUrl(tabUrl)) {
          pdfUrl = tabUrl;
        }
        if (!pdfUrl) {
          resolve(null);
          return;
        }
        const text = await extractPdfTextFromUrl(pdfUrl);
        if (!text) {
          resolve(null);
          return;
        }
        pdfFullText = text;
        const selected = text.slice(0, 800);
        const context = text.slice(0, 5000);
        resolve({
          selectedText: selected,
          contextText: context,
          contentType: "article",
          pageUrl: pdfUrl,
        });
      } catch {
        resolve(null);
      }
    });
  });
}

async function getActivePdfUrl(): Promise<string | null> {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      const tabUrl = tab?.url || "";
      const viewerFile = tryGetViewerPdfUrl(tabUrl);
      if (viewerFile) return resolve(viewerFile);
      if (isPdfUrl(tabUrl)) return resolve(tabUrl);
      resolve(null);
    });
  });
}

function showToast(message: string, durationMs = 2800) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.style.display = "block";
  window.setTimeout(() => {
    if (toastEl.textContent === message) {
      toastEl.style.display = "none";
    }
  }, durationMs);
}

async function ensureSelectionOrWarn(): Promise<boolean> {
  if (pageContext?.selectedText && pageContext.selectedText.trim().length > 0) {
    return true;
  }
  const latest = await refreshPageContext();
  if (latest && latest.selectedText && latest.selectedText.trim()) {
    pageContext = latest;
    return true;
  }
  const pdfUrl = await getActivePdfUrl();
  if (pdfUrl) {
    if (pdfHint) pdfHint.style.display = "flex";
    showToast("No selection found. Copy text (Cmd/Ctrl+C), then click Use clipboard.", 3200);
    return false;
  }
  showToast("No selection found. Select text or click Use clipboard.", 3000);
  return false;
}

function buildYouTubeBlock(yt: Exclude<YouTubeDetails, null>): string {
  const header = "YouTube Video Context";
  const parts: string[] = [];
  parts.push(`${header}`);
  if (yt.title) parts.push(`Title: ${yt.title}`);
  if (yt.channel) parts.push(`Channel: ${yt.channel}`);
  if (yt.url) parts.push(`URL: ${yt.url}`);
  if (yt.description) {
    parts.push(`Description:\n${yt.description}`);
  }
  if (yt.comments && yt.comments.length) {
    const top = yt.comments.slice(0, 50).map((c) => `- ${c}`).join("\n");
    parts.push(`Top comments:\n${top}`);
  }
  return parts.join("\n") + "\n";
}

async function maybeFetchYouTubeContext(): Promise<void> {
  if (appliedYouTubeBlock) return;
  const tabId = await getActiveTabId();
  if (!tabId) return;
  const yt: YouTubeDetails = await new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, { type: "GET_YOUTUBE_CONTEXT", maxComments: 50 }, (resp) => {
        if (chrome.runtime.lastError) {
          resolve(null);
        } else {
          resolve(resp as YouTubeDetails);
        }
      });
    } catch {
      resolve(null);
    }
  });
  if (!yt) return;
  const block = buildYouTubeBlock(yt);
  if (!pageContext) {
    pageContext = {
      selectedText: "",
      contextText: block.slice(0, 5000),
      contentType: "article",
      pageUrl: yt.url,
    };
  } else {
    const combined = `${pageContext.contextText || ""}\n\n${block}`.trim();
    pageContext.contextText = combined.slice(0, 5000);
    if (!pageContext.pageUrl) pageContext.pageUrl = yt.url;
  }
  appliedYouTubeBlock = true;
  renderContextPanel();
}

function normalizeCollapsed(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizeWithIndexMap(text: string): { normalized: string; map: number[] } {
  const map: number[] = [];
  const out: string[] = [];
  let lastWasSpace = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!lastWasSpace) {
        out.push(" ");
        map.push(i);
        lastWasSpace = true;
      }
    } else {
      out.push(ch);
      map.push(i);
      lastWasSpace = false;
    }
  }
  return { normalized: out.join(""), map };
}

function findAnchoredPdfContext(
  fullText: string,
  anchorRaw: string,
  targetLen = 5000,
  preEachSide = 2000
): string | null {
  const postEachSide = Math.max(0, targetLen - preEachSide - (anchorRaw?.length || 0));
  const { normalized: normFull, map } = normalizeWithIndexMap(fullText);
  const normAnchorBase = normalizeCollapsed(anchorRaw);
  if (!normAnchorBase) return null;

  const candidates: string[] = [];
  candidates.push(normAnchorBase);
  const cap = Math.min(normAnchorBase.length, 400);
  if (cap < normAnchorBase.length) candidates.push(normAnchorBase.slice(0, cap));
  [200, 120, 80, 60, 40].forEach((n) => {
    if (normAnchorBase.length > n) candidates.push(normAnchorBase.slice(0, n));
  });

  let idx = -1;
  let matchLen = 0;
  for (const cand of candidates) {
    if (!cand) continue;
    idx = normFull.indexOf(cand);
    if (idx !== -1) {
      matchLen = cand.length;
      break;
    }
  }
  if (idx === -1) return null;

  const startNorm = Math.max(0, idx - preEachSide);
  const endNorm = Math.min(normFull.length, idx + matchLen + postEachSide);

  const startOrig = map[startNorm] ?? 0;
  const endOrig = endNorm >= normFull.length ? fullText.length : (map[endNorm - 1] ?? fullText.length - 1) + 1;
  const slice = fullText.slice(startOrig, endOrig);
  return slice;
}

async function setSelectedFromClipboard() {
  try {
    const clip = await navigator.clipboard.readText();
    const cleaned = clip.trim();
    if (!cleaned) return;
    const pdfUrl = pageContext?.pageUrl || (await getActivePdfUrl()) || undefined;
    if (!pageContext) {
      // Initialize bare context with clipboard as selection
      pageContext = {
        selectedText: cleaned,
        contextText: cleaned,
        contentType: "article",
        pageUrl: pdfUrl,
      };
    } else {
      pageContext.selectedText = cleaned;
      // Optionally keep context; if we have full PDF text, keep the same 5k window
      // keep existing context until we compute anchored
    }
    // Compute anchored context via either cached full text or by querying PDF by URL
    if (pdfUrl) {
      try {
        const anchoredByUrl = await extractPdfContextAroundAnchor(pdfUrl, cleaned);
        if (anchoredByUrl) {
          pageContext.contextText = anchoredByUrl;
          renderContextPanel();
          return;
        }
      } catch {
        // ignore
      }
    }
    if (pdfFullText) {
      const anchored = findAnchoredPdfContext(pdfFullText, cleaned);
      pageContext.contextText = anchored || pdfFullText.slice(0, 5000);
    }
    renderContextPanel();
  } catch {
    // ignore
  }
}

async function sendMessage(text: string) {
  if (!text.trim()) return;

  // Require a selection to build context
  const hasSelection = await ensureSelectionOrWarn();
  if (!hasSelection) return;

  // Add user message
  chatHistory.push({ role: "user", content: text });
  renderMessages();
  inputEl.value = "";
  inputEl.disabled = true;
  sendBtn.disabled = true;

  // Placeholder assistant message to stream into
  const assistantMsg: ChatMessage = { role: "assistant", content: "", loading: true };
  chatHistory.push(assistantMsg);
  renderMessages();

  try {
    // Exclude the empty assistant placeholder from the request history
    const historyForRequest = chatHistory.filter(
      (m) => !(m.role === "assistant" && m.content === "")
    );

    // Ensure we have the freshest selection context at send time
    if (!pageContext) {
      const latest = await refreshPageContext();
      if (latest) {
        pageContext = latest;
        renderContextPanel();
      } else {
        // Try PDF extraction if normal selection is unavailable
        const pdfCtx = await maybeExtractPdfContext();
        if (pdfCtx) {
          pageContext = pdfCtx;
          renderContextPanel();
        }
      }
    }
    // If we have a PDF body, try to anchor context around selected/copied text on user gesture
    if (pdfFullText) {
      let anchor = pageContext?.selectedText || "";
      // If no selectedText or it's not found, try clipboard (allowed on click)
      const tryAnchoring = async () => {
        if (!anchor) {
          try {
            const clip = await navigator.clipboard.readText();
            anchor = clip.trim();
            if (anchor) {
              if (!pageContext) {
                pageContext = {
                  selectedText: anchor,
                  contextText: "",
                  contentType: "article",
                  pageUrl: undefined,
                };
              } else {
                pageContext.selectedText = anchor;
              }
            }
          } catch {
            // ignore clipboard errors
          }
        }
        if (anchor) {
          let anchored = findAnchoredPdfContext(pdfFullText!, anchor);
          // If not found in cached text or selection may be outside first pages, try URL-based extraction
          if ((!anchored || anchored.length < 2000)) {
            const pdfUrl = pageContext?.pageUrl || (await getActivePdfUrl()) || undefined;
            if (pdfUrl) {
              try {
                const byUrl = await extractPdfContextAroundAnchor(pdfUrl, anchor);
                if (byUrl) anchored = byUrl;
              } catch {
                // ignore
              }
            }
          }
          if (anchored) {
            if (!pageContext) {
              pageContext = {
                selectedText: anchor,
                contextText: anchored,
                contentType: "article",
                pageUrl: (await getActivePdfUrl()) || undefined,
              };
            } else {
              pageContext.contextText = anchored;
              if (!pageContext.pageUrl) pageContext.pageUrl = (await getActivePdfUrl()) || undefined;
            }
            renderContextPanel();
          }
        }
      };
      await tryAnchoring();
    }
    // If YouTube, enrich context
    await maybeFetchYouTubeContext();

    const resp = await fetch(BACKEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: historyForRequest,
        context: pageContext || undefined,
      }),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Request failed: ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let gotFirst = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (!gotFirst) {
        gotFirst = true;
        assistantMsg.loading = false;
        assistantMsg.content += chunk;
        // Render once to replace skeleton with md container
        renderMessages();
        // Cache last assistant md element for incremental updates
        const wraps = messagesEl.querySelectorAll(".msg.assistant");
        const last = wraps[wraps.length - 1] as HTMLElement | undefined;
        lastAssistantMdEl = last ? (last.querySelector(".md") as HTMLDivElement | null) : null;
        if (autoScrollEnabled) scrollToBottom();
      } else {
        assistantMsg.content += chunk;
        if (lastAssistantMdEl && streamUpdateTimer === null) {
          streamUpdateTimer = window.setTimeout(() => {
            try {
              marked.setOptions({ breaks: true, gfm: true });
              const html = marked.parse(normalizeForMarkdown(assistantMsg.content || ""));
              lastAssistantMdEl!.innerHTML = DOMPurify.sanitize(html as string);
            } catch {
              lastAssistantMdEl!.textContent = assistantMsg.content;
            } finally {
              streamUpdateTimer = null;
              if (autoScrollEnabled) scrollToBottom();
            }
          }, 60);
        }
      }
    }
  } catch (err) {
    assistantMsg.loading = false;
    assistantMsg.content += (assistantMsg.content ? "\n\n" : "") + "[Error receiving stream]";
    renderMessages();
    console.error(err);
  } finally {
    inputEl.disabled = false;
    sendBtn.disabled = false;
    inputEl.focus();
  }
}

sendBtn.addEventListener("click", () => sendMessage(inputEl.value));
inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage(inputEl.value);
  }
});

if (useClipboardBtn) {
  useClipboardBtn.addEventListener("click", () => {
    setSelectedFromClipboard();
  });
}

if (refreshContextBtn) {
  refreshContextBtn.addEventListener("click", async () => {
    const latest = await refreshPageContext();
    if (latest) {
      pageContext = latest;
      renderContextPanel();
      return;
    }
    const pdfCtx = await maybeExtractPdfContext();
    if (pdfCtx) {
      pageContext = pdfCtx;
      renderContextPanel();
    }
  });
}

// Optional: greet
chatHistory.push({
  role: "assistant",
  content: "Hi! Ask me anything about your selected text or clipboard content",
});
renderMessages();

// Theme: apply saved setting on load
(function applySavedTheme() {
  try {
    const saved = localStorage.getItem("theme");
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initial = saved || (prefersDark ? "dark" : "light");
    if (initial === "dark") {
      document.body.classList.add("dark-mode");
      if (themeIcon) themeIcon.textContent = "☀️";
    } else {
      document.body.classList.remove("dark-mode");
      if (themeIcon) themeIcon.textContent = "🌙";
    }
  } catch {
    // ignore storage errors
  }
})();

// Theme: toggle and persist
if (themeToggleBtn) {
  themeToggleBtn.addEventListener("click", () => {
    const enabled = document.body.classList.toggle("dark-mode");
    if (themeIcon) themeIcon.textContent = enabled ? "☀️" : "🌙";
    try {
      localStorage.setItem("theme", enabled ? "dark" : "light");
    } catch {
      // ignore
    }
  });
}

// Fetch selection context from the active tab if available
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.id) return;
  try {
    // Track user scroll intent to toggle auto-scroll
    messagesEl.addEventListener("scroll", () => {
      autoScrollEnabled = isNearBottom();
    });

    // Show PDF banner if a PDF is detected
    const tabUrl = tab?.url || "";
    if (pdfHint && (tryGetViewerPdfUrl(tabUrl) || isPdfUrl(tabUrl))) {
      pdfHint.style.display = "flex";
    }

    chrome.tabs.sendMessage(
      tab.id,
      { type: "GET_SELECTION_CONTEXT" },
      async (response) => {
        if (chrome.runtime.lastError) {
          // content script isn't available on this page; attempt PDF fallback
          const pdfCtx = await maybeExtractPdfContext();
          if (pdfCtx) {
            pageContext = pdfCtx;
            renderContextPanel();
            await maybeFetchYouTubeContext();
          }
          return;
        }
        if (response && response.selectedText && response.contextText) {
          pageContext = {
            selectedText: response.selectedText,
            contextText: response.contextText,
            contentType: response.contentType,
            pageUrl: response.pageUrl,
          };
          renderContextPanel();
          await maybeFetchYouTubeContext();
        } else {
          // No selection yet; try PDF fallback immediately
          const pdfCtx = await maybeExtractPdfContext();
          if (pdfCtx) {
            pageContext = pdfCtx;
            renderContextPanel();
            await maybeFetchYouTubeContext();
          }
        }
      }
    );
  } catch {
    // ignore
  }
});

// Banner and actions
if (bannerClipboard) {
  bannerClipboard.addEventListener("click", async () => {
    await setSelectedFromClipboard();
    if (pdfHint) pdfHint.style.display = "none";
  });
}
if (actionClipboard) {
  actionClipboard.addEventListener("click", () => setSelectedFromClipboard());
}
if (actionExplain) {
  actionExplain.addEventListener("click", () => {
    inputEl.value = "Explain the selected text";
    sendMessage(inputEl.value);
  });
}
if (actionSummarize) {
  actionSummarize.addEventListener("click", () => {
    inputEl.value = "Summarize the selected text";
    sendMessage(inputEl.value);
  });
}
