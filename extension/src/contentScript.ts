import { handleSelection } from "./content/selection";
import type { ExtractedContext } from "./content/types";

let lastContext: ExtractedContext | null = null;

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function loadTopYouTubeComments(targetCount: number): Promise<string[]> {
  const commentsHost = document.querySelector("ytd-comments");
  if (!commentsHost) return [];

  // Bring comments into view to trigger initial load
  try {
    commentsHost.scrollIntoView({ behavior: "instant", block: "start" });
  } catch {
    // ignore
  }
  await sleep(600);

  let attempts = 0;
  const maxAttempts = 40; // ~40 * (scroll + wait) to load many comments

  const getComments = (): Element[] =>
    Array.from(
      document.querySelectorAll(
        "ytd-comments #contents ytd-comment-thread-renderer #content-text"
      )
    );

  while (attempts < maxAttempts) {
    const items = getComments();
    if (items.length >= targetCount) break;

    // Scroll the last visible comment into view to trigger more loading
    const last = items[items.length - 1];
    if (last && last instanceof HTMLElement) {
      try {
        last.scrollIntoView({ behavior: "instant", block: "end" });
      } catch {
        window.scrollBy({ top: window.innerHeight, behavior: "auto" });
      }
    } else {
      // Fallback: generic scroll
      window.scrollBy({ top: window.innerHeight, behavior: "auto" });
    }

    attempts++;
    await sleep(800);
  }

  const finalItems = getComments().slice(0, targetCount);
  return finalItems
    .map((n) => normalizeWhitespace(n.textContent || ""))
    .filter(Boolean);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_SELECTION_CONTEXT") {
    sendResponse(lastContext);
    return;
  }
  if (message.type === "EXTRACT_SELECTION_CONTEXT") {
    const ctx = handleSelection();
    if (ctx) {
      lastContext = ctx;
      sendResponse(lastContext);
    } else {
      sendResponse(null);
    }
    return;
  }
  if (message.type === "GET_YOUTUBE_CONTEXT") {
    (async () => {
      if (
        !location.host.includes("youtube.com") ||
        !location.pathname.startsWith("/watch")
      ) {
        sendResponse(null);
        return;
      }
      try {
        const getText = (sel: string): string => {
          const el = document.querySelector(sel);
          return normalizeWhitespace(el?.textContent || "");
        };
        // Try to expand description if a toggle exists
        try {
          const expander =
            (document.querySelector(
              "ytd-text-inline-expander[slot='description'] #expand"
            ) as HTMLElement | null) ||
            (document.querySelector(
              "#description-inline-expander #expand"
            ) as HTMLElement | null);
          if (expander) expander.click();
        } catch {
          // ignore
        }
        await sleep(200);

        // Title
        const title =
          getText("h1.ytd-watch-metadata") ||
          getText("ytd-watch-metadata h1") ||
          getText("#above-the-fold h1") ||
          document.title.replace(/ - YouTube$/i, "");
        // Channel
        const channel =
          getText("#owner #channel-name a") ||
          getText("#channel-name #text") ||
          getText("ytd-channel-name a") ||
          "";
        // Description
        const description =
          getText("#description-inline-expander") ||
          getText("ytd-text-inline-expander[slot='description']") ||
          getText("#description") ||
          "";

        const maxComments: number =
          typeof message.maxComments === "number" && message.maxComments > 0
            ? Math.min(message.maxComments, 200)
            : 50;
        const comments = await loadTopYouTubeComments(maxComments);

        sendResponse({
          url: location.href,
          title,
          channel,
          description,
          comments,
        });
      } catch {
        sendResponse(null);
      }
    })();
    return true; // keep the message channel open for async sendResponse
  }
});


document.addEventListener("mouseup", () => {
  const ctx = handleSelection();
  if (ctx) {
    lastContext = ctx;
  }
});

document.addEventListener("selectionchange", () => {
  // Light debounce to avoid excessive work during drag-select
  let timer = (window as any).__small_gpt_sel_timer as number | undefined;
  if (timer) {
    clearTimeout(timer);
  }
  (window as any).__small_gpt_sel_timer = window.setTimeout(() => {
    const ctx = handleSelection();
    if (ctx) {
      lastContext = ctx;
    }
  }, 150);
});
