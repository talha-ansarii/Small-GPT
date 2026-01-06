import { extractContext } from "./extrator";
import type { ExtractedContext } from "../../types";

export function handleSelection(): ExtractedContext | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;

  const selectedText = selection.toString().trim();
  if (!selectedText) return null;

  const range = selection.getRangeAt(0);

  return extractContext(range, selectedText);
}
