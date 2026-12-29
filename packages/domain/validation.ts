import { EditorialError } from './model.ts';
import type { PhotoReference, Suggestion } from './model.ts';

export const ILLEGIBLE = '[ilegível]';
export const MAX_TEXT_LENGTH = 1_000_000;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;

export function assertId(id: string): void {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id))
    throw new EditorialError('INVALID_ID', 'Identificador inválido.');
}

export function cleanTitle(title: string): string {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 200)
    throw new EditorialError('INVALID_TITLE', 'Digite um título de até 200 caracteres.');
  return title.trim();
}

export function assertText(text: string): void {
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH || text.includes('\0'))
    throw new EditorialError('INVALID_TEXT', 'O texto é inválido ou excede o limite da página.');
}

export function copyPhoto(photo: PhotoReference): PhotoReference {
  assertId(photo?.id);
  if (!/^[a-f0-9]{64}$/.test(photo.sha256) ||
      !['image/jpeg', 'image/png'].includes(photo.mime) ||
      !Number.isSafeInteger(photo.byteLength) || photo.byteLength <= 0 ||
      photo.byteLength > MAX_PHOTO_BYTES)
    throw new EditorialError('INVALID_PHOTO', 'A referência da foto é inválida.');
  return { id: photo.id, sha256: photo.sha256, mime: photo.mime, byteLength: photo.byteLength };
}

export function assertSuggestion(suggestion: Suggestion, source: string): void {
  if (!suggestion || typeof suggestion !== 'object')
    throw new EditorialError('INVALID_SUGGESTION', 'Sugestão inválida.');
  assertId(suggestion.id);
  const { start, end, expected, replacement, explanation, kind } = suggestion;
  if (!['portugues', 'clareza', 'manual'].includes(kind) ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end <= start || end > source.length ||
      typeof expected !== 'string' || source.slice(start, end) !== expected ||
      typeof explanation !== 'string' || !explanation.trim() || explanation.length > 500)
    throw new EditorialError('INVALID_SUGGESTION', 'A sugestão não corresponde à versão atual.');
  assertText(replacement);
  // Offsets are UTF-16 code units. Do not bisect a surrogate pair.
  for (const boundary of [start, end]) {
    if (boundary > 0 && boundary < source.length &&
        source.charCodeAt(boundary - 1) >= 0xd800 && source.charCodeAt(boundary - 1) <= 0xdbff &&
        source.charCodeAt(boundary) >= 0xdc00 && source.charCodeAt(boundary) <= 0xdfff)
      throw new EditorialError('INVALID_SUGGESTION', 'O trecho divide um caractere.');
  }
}
