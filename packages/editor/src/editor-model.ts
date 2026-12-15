import type { DocumentGeometry, DocumentParagraphStyle, DocumentQuery, DocumentReview, DocumentSelection, QueryResults } from "@onodocs/sdk";
import type { DocumentSource, PageSource } from "@onodocs/sdk/browser";

export type EditorMode = "view" | "edit" | "review" | "form";

export interface EditorDocument {
  readonly content: DocumentQuery<"document">;
  readonly geometry: DocumentGeometry;
  readonly pages: readonly PageSource[];
  readonly pageSequence: NonNullable<DocumentSource["pageSequence"]>;
  snapshot(): DocumentQuery<"document">;
  paragraphStyles(): QueryResults<DocumentParagraphStyle>;
  readReview(options: { readonly signal: AbortSignal }): Promise<DocumentReview>;
}

export interface TextActions {
  readonly document: EditorDocument | undefined;
  readonly mode: EditorMode;
  readonly selection: DocumentSelection | undefined;
  replace(selection: DocumentSelection, text: string, snapshot: DocumentQuery<"document">, signal: AbortSignal): Promise<unknown>;
}
