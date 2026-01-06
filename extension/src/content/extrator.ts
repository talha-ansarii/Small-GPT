import type { ExtractedContext, ContentType } from "./types";

const MAX_CONTEXT_CHARS = 5000;   // hard cap
const MAX_BLOCKS_EACH_SIDE = 100;   // symmetric expansion
const MAX_CHARS = 1200;


const BLOCK_TAGS = new Set([
  "P",
  "LI",
  "PRE",
  "CODE",
  "BLOCKQUOTE",
  "ARTICLE",
  "SECTION",
  "DIV",
]);

function isRelevantBlock(el: HTMLElement): boolean {
  if (!hasMeaningfulText(el)) return false;

  const style = window.getComputedStyle(el);
  if (style.display === "none") return false;

  const text = el.innerText.toLowerCase();

  // exclude common UI junk
  if (
    text.includes("cookie") ||
    text.includes("sign up") ||
    text.includes("log in") ||
    text.includes("subscribe")
  ) {
    return false;
  }

  return true;
}

function collectExpandedContext(
  anchor: HTMLElement,
  contentType: ContentType
): string {
  if (contentType === "code") {
    return anchor.innerText;
  }

  const blocks: HTMLElement[] = [anchor];
  let totalChars = anchor.innerText.length;

  let prev = anchor.previousElementSibling;
  let next = anchor.nextElementSibling;

  let addedPrev = 0;
  let addedNext = 0;

  while (
    (prev || next) &&
    totalChars < MAX_CONTEXT_CHARS &&
    (addedPrev < MAX_BLOCKS_EACH_SIDE || addedNext < MAX_BLOCKS_EACH_SIDE)
  ) {
    if (prev && addedPrev < MAX_BLOCKS_EACH_SIDE) {
      if (prev instanceof HTMLElement && isRelevantBlock(prev)) {
        blocks.unshift(prev);
        totalChars += prev.innerText.length;
        addedPrev++;
      }
      prev = prev.previousElementSibling;
    }

    if (next && addedNext < MAX_BLOCKS_EACH_SIDE) {
      if (next instanceof HTMLElement && isRelevantBlock(next)) {
        blocks.push(next);
        totalChars += next.innerText.length;
        addedNext++;
      }
      next = next.nextElementSibling;
    }

    if (totalChars >= MAX_CONTEXT_CHARS) break;
  }

  return blocks.map((b) => b.innerText).join("\n\n");
}


function hasMeaningfulText(el: HTMLElement): boolean {
  const text = el.innerText?.trim();
  return Boolean(text && text.length >= 20);
}


function findAnchorBlock(node: Node): HTMLElement {
  let current: Node | null =
    node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;

  while (current) {
    if (
      current instanceof HTMLElement &&
      BLOCK_TAGS.has(current.tagName) &&
      hasMeaningfulText(current)
    ) {
      return current;
    }
    current = current.parentElement;
  }

  return document.body;
}
function getSiblingBlock(
  el: HTMLElement,
  direction: "previous" | "next"
): HTMLElement | null {
  let sibling =
    direction === "previous"
      ? el.previousElementSibling
      : el.nextElementSibling;

  while (sibling) {
    if (
      sibling instanceof HTMLElement &&
      BLOCK_TAGS.has(sibling.tagName) &&
      hasMeaningfulText(sibling)
    ) {
      return sibling;
    }
    sibling =
      direction === "previous"
        ? sibling.previousElementSibling
        : sibling.nextElementSibling;
  }

  return null;
}


function collectContextBlocks(
  anchor: HTMLElement,
  contentType: ContentType
): string[] {
  const blocks: HTMLElement[] = [];

  if (contentType === "code") {
    blocks.push(anchor);
    return blocks.map((el) => el.innerText);
  }

  const prev = getSiblingBlock(anchor, "previous");
  const next = getSiblingBlock(anchor, "next");

  if (prev) blocks.push(prev);
  blocks.push(anchor);
  if (next) blocks.push(next);

  return blocks.map((el) => el.innerText);
}


function detectContentType(el: HTMLElement): ContentType {
  if (el.tagName === "PRE" || el.tagName === "CODE") {
    return "code";
  }

  if (looksLikeChat(el)) {
    return "chat";
  }

  return "article";
}

function looksLikeChat(el: HTMLElement): boolean {
  const parent = el.closest("[data-message-id], .message, .chat, .assistant");
  return Boolean(parent);
}

function normalizeAndTrim(text: string, selectedText: string): string {
  let normalized = text.replace(/\s+/g, " ").trim();

  if (normalized.length <= MAX_CHARS) {
    return normalized;
  }

  // Ensure selected text is always present
  const anchorIndex = normalized.indexOf(selectedText);
  if (anchorIndex === -1) {
    return normalized.slice(0, MAX_CHARS);
  }

  const start = Math.max(0, anchorIndex - MAX_CHARS / 2);
  return normalized.slice(start, start + MAX_CHARS);
}



export function extractContext(
  range: Range,
  selectedText: string
): ExtractedContext {
  const anchorBlock = findAnchorBlock(range.startContainer);

  const contentType = detectContentType(anchorBlock);

  const contextText = normalizeAndTrim(
    collectExpandedContext(anchorBlock, contentType),
    selectedText
  );

  return {
    selectedText,
    contextText,
    contentType,
    pageUrl: window.location.href,
  };
}
