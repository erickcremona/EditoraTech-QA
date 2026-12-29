/**
 * Portable editorial model. IDs are opaque, application-issued identifiers;
 * image bytes and operating-system paths are deliberately outside this model.
 */
export type PhotoReference = Readonly<{
  id: string;
  sha256: string;
  mime: 'image/jpeg' | 'image/png';
  byteLength: number;
}>;

export type PageSource = Readonly<{ kind: 'text' }> |
  Readonly<{ kind: 'photo'; original: PhotoReference }>;

export type TextVersion = Readonly<{
  id: string;
  kind: 'original' | 'transcription' | 'reviewed';
  text: string;
  parentId: string | null;
}>;

export type Suggestion = Readonly<{
  id: string;
  kind: 'portugues' | 'clareza' | 'manual';
  start: number;
  end: number;
  expected: string;
  replacement: string;
  explanation: string;
}>;

export type Decision = Readonly<{ kind: 'accept' | 'reject' }> |
  Readonly<{ kind: 'edit'; replacement: string }>;

export type ReviewItem = Readonly<{
  suggestion: Suggestion;
  decision: Decision | null;
}>;

export type Review = Readonly<{
  baseVersionId: string;
  items: readonly ReviewItem[];
}>;

export type Page = Readonly<{
  id: string;
  title: string;
  source: PageSource;
  draft: string | null;
  versions: readonly TextVersion[];
  review: Review | null;
}>;

export type Chapter = Readonly<{
  id: string;
  title: string;
  pages: readonly Page[];
}>;

export type Journey = 'paper' | 'write' | 'review' | 'book';
export type Position = Readonly<{
  journey: Journey;
  chapterId: string | null;
  pageId: string | null;
  // Flow-specific step IDs, not arbitrary UI redirects.
  step: string;
}>;

export type Work = Readonly<{
  id: string;
  title: string;
  revision: number;
  chapters: readonly Chapter[];
  position: Position | null;
}>;

export type EditorialErrorCode =
  'INVALID_ID' | 'INVALID_TITLE' | 'INVALID_TEXT' | 'INVALID_PHOTO' |
  'NOT_FOUND' | 'DUPLICATE_ID' | 'INVALID_ORDER' | 'INVALID_POSITION' |
  'INVALID_STATE' | 'UNRESOLVED_TEXT' | 'STALE_VERSION' |
  'INVALID_SUGGESTION' | 'OVERLAPPING_SUGGESTIONS' | 'PENDING_DECISIONS' |
  'CONFLICT' | 'DUPLICATE_OPERATION' | 'INVALID_OPERATION';

export class EditorialError extends Error {
  readonly code: EditorialErrorCode;
  constructor(code: EditorialErrorCode, message: string) {
    super(message);
    this.name = 'EditorialError';
    this.code = code;
  }
}
