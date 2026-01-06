export type ContentType = "chat" | "article" | "code";

export interface ExtractedContext {
  selectedText: string;
  contextText: string;
  contentType: ContentType;
  pageUrl: string;
}
