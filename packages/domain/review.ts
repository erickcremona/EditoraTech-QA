import { EditorialError } from './model.ts';
import type { Page, Review, Suggestion, Decision, TextVersion } from './model.ts';
import { MAX_TEXT_LENGTH, assertId, assertText, assertSuggestion } from './validation.ts';

function currentVersion(page: Page): TextVersion {
  const version = page.versions.at(-1);
  if (!version) throw new EditorialError('INVALID_STATE', 'Confirme o texto antes de revisar.');
  return version;
}

function requireReview(page: Page): { review: Review; base: TextVersion } {
  const base = currentVersion(page);
  if (!page.review) throw new EditorialError('INVALID_STATE', 'Não há revisão em andamento.');
  if (page.review.baseVersionId !== base.id)
    throw new EditorialError('STALE_VERSION', 'A versão mudou. Confira novamente.');
  return { review: page.review, base };
}

export function startReview(page: Page, baseId: string, suggestions: readonly Suggestion[]): Page {
  const base = currentVersion(page);
  if (base.id !== baseId) throw new EditorialError('STALE_VERSION', 'A versão mudou. Confira novamente.');
  if (page.review || page.draft !== null)
    throw new EditorialError('INVALID_STATE', 'Conclua ou descarte a etapa atual antes de revisar.');
  if (!Array.isArray(suggestions) || suggestions.length === 0 || suggestions.length > 1000)
    throw new EditorialError('INVALID_SUGGESTION', 'Selecione sugestões ou mantenha o texto como está.');
  const ids = new Set<string>();
  const ordered = suggestions.map(s => {
    assertSuggestion(s, base.text);
    if (ids.has(s.id)) throw new EditorialError('DUPLICATE_ID', 'Sugestão duplicada.');
    ids.add(s.id);
    return { id: s.id, kind: s.kind, start: s.start, end: s.end,
      expected: s.expected, replacement: s.replacement, explanation: s.explanation };
  }).sort((a, b) => a.start - b.start);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i - 1].end > ordered[i].start)
      throw new EditorialError('OVERLAPPING_SUGGESTIONS', 'As sugestões se sobrepõem. Confira os trechos.');
  }
  return { ...page, review: {
    baseVersionId: base.id, items: ordered.map(suggestion => ({ suggestion, decision: null }))
  } };
}

export function decideSuggestion(page: Page, suggestionId: string, decision: Decision): Page {
  const { review } = requireReview(page);
  assertId(suggestionId);
  if (!decision || !['accept', 'reject', 'edit'].includes(decision.kind))
    throw new EditorialError('INVALID_SUGGESTION', 'Escolha uma decisão válida.');
  if (decision.kind === 'edit') assertText(decision.replacement);
  if (!review.items.some(item => item.suggestion.id === suggestionId))
    throw new EditorialError('NOT_FOUND', 'Sugestão não encontrada.');
  const saved: Decision = decision.kind === 'edit'
    ? { kind: 'edit', replacement: decision.replacement } : { kind: decision.kind };
  return { ...page, review: { ...review,
    items: review.items.map(item => item.suggestion.id === suggestionId
      ? { ...item, decision: saved } : item)
  } };
}

export function reviewPreview(page: Page): string {
  const { review, base } = requireReview(page);
  let text = '';
  let cursor = 0;
  for (const { suggestion, decision } of review.items) {
    assertSuggestion(suggestion, base.text);
    if (suggestion.start < cursor)
      throw new EditorialError('OVERLAPPING_SUGGESTIONS', 'As sugestões se sobrepõem.');
    // Keep every undecided or rejected span exactly as authored.
    text += base.text.slice(cursor, suggestion.start);
    text += decision?.kind === 'accept' ? suggestion.replacement
      : decision?.kind === 'edit' ? decision.replacement : suggestion.expected;
    cursor = suggestion.end;
    if (text.length > MAX_TEXT_LENGTH) assertText(text);
  }
  text += base.text.slice(cursor);
  assertText(text);
  return text;
}

export function saveReview(page: Page, versionId: string, confirmedPreview: string): Page {
  const { review, base } = requireReview(page);
  assertId(versionId);
  if (review.items.some(item => item.decision === null))
    throw new EditorialError('PENDING_DECISIONS', 'Decida as sugestões restantes ou mantenha o texto original.');
  const text = reviewPreview(page);
  if (text !== confirmedPreview)
    throw new EditorialError('STALE_VERSION', 'A prévia mudou. Confira novamente.');
  if (page.versions.some(version => version.id === versionId))
    throw new EditorialError('DUPLICATE_ID', 'Versão duplicada.');
  if (!text.trim()) throw new EditorialError('INVALID_TEXT', 'A página não pode ficar vazia.');
  // Declining everything needs no artificial version.
  if (text === base.text) return { ...page, review: null };
  const version: TextVersion = { id: versionId, kind: 'reviewed', text, parentId: base.id };
  return { ...page, versions: [...page.versions, version], review: null };
}

export function skipReview(page: Page): Page {
  currentVersion(page);
  return { ...page, review: null };
}
