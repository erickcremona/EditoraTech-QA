import { EditorialError } from './model.ts';
import type { Work, Chapter, Page, PageSource, Position, Suggestion, Decision, TextVersion } from './model.ts';
import { ILLEGIBLE, assertId, assertText, cleanTitle, copyPhoto } from './validation.ts';
import { startReview, decideSuggestion, saveReview, skipReview } from './review.ts';

export type EditorialCommand =
  | { type: 'renameWork'; title: string }
  | { type: 'addChapter'; chapterId: string; title: string }
  | { type: 'renameChapter'; chapterId: string; title: string }
  | { type: 'orderChapters'; ids: readonly string[] }
  | { type: 'addPage'; chapterId: string; pageId: string; title: string; source: PageSource }
  | { type: 'renamePage'; chapterId: string; pageId: string; title: string }
  | { type: 'orderPages'; chapterId: string; ids: readonly string[] }
  | { type: 'editDraft'; chapterId: string; pageId: string; text: string }
  | { type: 'resolveIllegible'; chapterId: string; pageId: string; offset: number; replacement: string }
  | { type: 'confirmText'; chapterId: string; pageId: string; versionId: string }
  | { type: 'startReview'; chapterId: string; pageId: string; baseVersionId: string; suggestions: readonly Suggestion[] }
  | { type: 'decideSuggestion'; chapterId: string; pageId: string; suggestionId: string; decision: Decision }
  | { type: 'saveReview'; chapterId: string; pageId: string; versionId: string; confirmedPreview: string }
  | { type: 'skipReview'; chapterId: string; pageId: string }
  | { type: 'setPosition'; position: Position };

export function createWork(id: string, title: string): Work {
  assertId(id);
  return { id, title: cleanTitle(title), revision: 0, chapters: [], position: null };
}

function chapterOf(work: Work, id: string): Chapter {
  assertId(id);
  const chapter = work.chapters.find(item => item.id === id);
  if (!chapter) throw new EditorialError('NOT_FOUND', 'Capítulo não encontrado nesta obra.');
  return chapter;
}
function pageOf(chapter: Chapter, id: string): Page {
  assertId(id);
  const page = chapter.pages.find(item => item.id === id);
  if (!page) throw new EditorialError('NOT_FOUND', 'Página não encontrada neste capítulo.');
  return page;
}
function changeChapter(work: Work, id: string, change: (chapter: Chapter) => Chapter): Work {
  const updated = change(chapterOf(work, id));
  return { ...work, chapters: work.chapters.map(c => c.id === id ? updated : c) };
}
function changePage(work: Work, chapterId: string, id: string, change: (page: Page) => Page): Work {
  return changeChapter(work, chapterId, chapter => {
    const updated = change(pageOf(chapter, id));
    return { ...chapter, pages: chapter.pages.map(p => p.id === id ? updated : p) };
  });
}
function ordered<T extends { id: string }>(items: readonly T[], ids: readonly string[]): readonly T[] {
  if (!Array.isArray(ids) || ids.length !== items.length || new Set(ids).size !== ids.length)
    throw new EditorialError('INVALID_ORDER', 'Informe cada item uma única vez.');
  const byId = new Map(items.map(item => [item.id, item]));
  return ids.map(id => {
    const item = byId.get(id);
    if (!item) throw new EditorialError('INVALID_ORDER', 'A ordem contém um item de outra obra ou capítulo.');
    return item;
  });
}
function requireDraft(page: Page): string {
  if (page.draft === null || page.versions.length || page.review)
    throw new EditorialError('INVALID_STATE', 'O texto fiel já foi confirmado. Use Revisar meu texto.');
  return page.draft;
}
function copySource(source: PageSource): PageSource {
  if (source?.kind === 'text') return { kind: 'text' };
  if (source?.kind === 'photo') return { kind: 'photo', original: copyPhoto(source.original) };
  throw new EditorialError('INVALID_PHOTO', 'Origem da página inválida.');
}
const steps = {
  paper: ['foto', 'transcricao', 'confirmar', 'guardar'],
  write: ['ideia', 'escrever', 'organizar', 'guardar'],
  review: ['versao', 'decidir', 'comparar', 'guardar'],
  book: ['capitulos', 'ordem', 'previa', 'exportar']
} as const;
function locate(work: Work, position: Position): Position {
  if (!position || !Object.hasOwn(steps, position.journey) ||
      !(steps[position.journey] as readonly string[]).includes(position.step))
    throw new EditorialError('INVALID_POSITION', 'A etapa não pertence ao fluxo escolhido.');
  const chapter = position.chapterId === null ? null : chapterOf(work, position.chapterId);
  if (position.pageId !== null && !chapter)
    throw new EditorialError('INVALID_POSITION', 'Escolha o capítulo da página.');
  const page = position.pageId !== null && chapter ? pageOf(chapter, position.pageId) : null;
  if (page && ((position.journey === 'paper' && page.source.kind !== 'photo') ||
      (position.journey === 'write' && page.source.kind !== 'text')))
    throw new EditorialError('INVALID_POSITION', 'A origem da página não pertence ao fluxo escolhido.');
  if (page && position.journey === 'review' && page.versions.length === 0)
    throw new EditorialError('INVALID_POSITION', 'Confirme o texto antes de revisar.');
  if (position.journey === 'book' && page)
    throw new EditorialError('INVALID_POSITION', 'A preparação do livro usa o nível da obra ou capítulo.');
  if (!page && ((position.journey === 'paper' && position.step !== 'foto') ||
      (position.journey === 'write' && position.step !== 'ideia') ||
      (position.journey === 'review' && position.step !== 'versao')))
    throw new EditorialError('INVALID_POSITION', 'Escolha uma página para continuar.');
  // This is a resume marker, not authorization to edit/export or invoke IA.
  return { journey: position.journey, chapterId: position.chapterId, pageId: position.pageId, step: position.step };
}

/** Deterministic state transition. The application layer owns revision/CAS. */
export function applyEditorialCommand(work: Work, command: EditorialCommand): Work {
  if (!command || typeof command !== 'object')
    throw new EditorialError('INVALID_OPERATION', 'Operação editorial inválida.');
  switch (command.type) {
    case 'renameWork': return { ...work, title: cleanTitle(command.title) };
    case 'addChapter': {
      assertId(command.chapterId);
      if (work.chapters.some(c => c.id === command.chapterId))
        throw new EditorialError('DUPLICATE_ID', 'Capítulo duplicado.');
      return { ...work, chapters: [...work.chapters,
        { id: command.chapterId, title: cleanTitle(command.title), pages: [] }] };
    }
    case 'renameChapter': return changeChapter(work, command.chapterId, c => ({ ...c, title: cleanTitle(command.title) }));
    case 'orderChapters': return { ...work, chapters: ordered(work.chapters, command.ids) };
    case 'addPage': {
      assertId(command.pageId);
      if (work.chapters.some(c => c.pages.some(p => p.id === command.pageId)))
        throw new EditorialError('DUPLICATE_ID', 'Página duplicada na obra.');
      const page: Page = { id: command.pageId, title: cleanTitle(command.title),
        source: copySource(command.source), draft: '', versions: [], review: null };
      return changeChapter(work, command.chapterId, c => ({ ...c, pages: [...c.pages, page] }));
    }
    case 'renamePage': return changePage(work, command.chapterId, command.pageId, p => ({ ...p, title: cleanTitle(command.title) }));
    case 'orderPages': return changeChapter(work, command.chapterId, c => ({ ...c, pages: ordered(c.pages, command.ids) }));
    case 'editDraft': return changePage(work, command.chapterId, command.pageId, p => {
      requireDraft(p); assertText(command.text);
      return { ...p, draft: command.text };
    });
    case 'resolveIllegible': return changePage(work, command.chapterId, command.pageId, p => {
      const draft = requireDraft(p);
      assertText(command.replacement);
      if (p.source.kind !== 'photo' || !Number.isSafeInteger(command.offset) || command.offset < 0 ||
          draft.slice(command.offset, command.offset + ILLEGIBLE.length) !== ILLEGIBLE ||
          !command.replacement.trim() || command.replacement.includes(ILLEGIBLE))
        throw new EditorialError('INVALID_STATE', 'Confira o trecho ilegível antes de corrigir.');
      const text = draft.slice(0, command.offset) + command.replacement +
        draft.slice(command.offset + ILLEGIBLE.length);
      assertText(text);
      return { ...p, draft: text };
    });
    case 'confirmText': return changePage(work, command.chapterId, command.pageId, p => {
      assertId(command.versionId);
      const text = requireDraft(p);
      if (!text.trim()) throw new EditorialError('INVALID_TEXT', 'Digite o texto da página.');
      if (p.source.kind === 'photo' && text.includes(ILLEGIBLE))
        throw new EditorialError('UNRESOLVED_TEXT', 'Há trechos ilegíveis. Guarde o rascunho e retome quando quiser.');
      const version: TextVersion = { id: command.versionId,
        kind: p.source.kind === 'photo' ? 'transcription' : 'original', text, parentId: null };
      return { ...p, draft: null, versions: [version] };
    });
    case 'startReview': return changePage(work, command.chapterId, command.pageId,
      p => startReview(p, command.baseVersionId, command.suggestions));
    case 'decideSuggestion': return changePage(work, command.chapterId, command.pageId,
      p => decideSuggestion(p, command.suggestionId, command.decision));
    case 'saveReview': return changePage(work, command.chapterId, command.pageId,
      p => saveReview(p, command.versionId, command.confirmedPreview));
    case 'skipReview': return changePage(work, command.chapterId, command.pageId, skipReview);
    case 'setPosition': return { ...work, position: locate(work, command.position) };
    default: throw new EditorialError('INVALID_OPERATION', 'Operação editorial não reconhecida.');
  }
}
