import { applyEditorialCommand, createWork } from '../domain/editorial.ts';
import type { EditorialCommand } from '../domain/editorial.ts';
import { EditorialError } from '../domain/model.ts';
import type { Work } from '../domain/model.ts';
import { assertId } from '../domain/validation.ts';
import type { OperationFingerprint, Receipt, WorkRepository } from '../contracts/work-repository.ts';

export type CreateRequest = Readonly<{
  workId: string; operationId: string; expectedRevision: null;
  command: { type: 'createWork'; title: string };
}>;
export type UpdateRequest = Readonly<{
  workId: string; operationId: string; expectedRevision: number;
  command: EditorialCommand;
}>;
export type EditorialRequest = CreateRequest | UpdateRequest;
export type EditorialResult = Readonly<{ work: Work; replayed: boolean }>;

/** Deterministic JSON; rejects values not representable by the local contract. */
function canonicalJson(value: unknown): string {
  const visited = new Set<object>();
  let nodes = 0;
  let units = 0;
  function budget(size: number): void {
    units += size;
    if (units > 5_000_000)
      throw new EditorialError('INVALID_OPERATION', 'Operação excede o limite aceito.');
  }
  function encode(v: unknown, depth: number): string {
    if (++nodes > 40_000 || depth > 24)
      throw new EditorialError('INVALID_OPERATION', 'Operação excede o limite aceito.');
    if (v === null || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'string') { budget(v.length); return JSON.stringify(v); }
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v !== 'object' || v === null || visited.has(v))
      throw new EditorialError('INVALID_OPERATION', 'Operação não é um objeto de dados válido.');
    visited.add(v);
    let result: string;
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length)
        throw new EditorialError('INVALID_OPERATION', 'Lista de dados inválida.');
      result = '[' + Array.from({ length: v.length }, (_, index) => {
        const descriptor = Object.getOwnPropertyDescriptor(v, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, 'value'))
          throw new EditorialError('INVALID_OPERATION', 'Lista de dados inválida.');
        return encode(descriptor.value, depth + 1);
      }).join(',') + ']';
    } else {
      const prototype = Object.getPrototypeOf(v);
      if (prototype !== Object.prototype && prototype !== null)
        throw new EditorialError('INVALID_OPERATION', 'Operação deve conter somente dados.');
      const properties = Object.getOwnPropertyDescriptors(v);
      result = '{' + Object.keys(properties).sort().map(key => {
        const descriptor = properties[key];
        if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable)
          throw new EditorialError('INVALID_OPERATION', 'Propriedade inválida na operação.');
        budget(key.length);
        return JSON.stringify(key) + ':' + encode(descriptor.value, depth + 1);
      }).join(',') + '}';
    }
    visited.delete(v);
    return result;
  }
  const result = encode(value, 0);
  if (result.length > 5_000_000)
    throw new EditorialError('INVALID_OPERATION', 'Operação excede o limite aceito.');
  return result;
}

export class EditorialService {
  readonly #repository: WorkRepository;
  readonly #fingerprint: OperationFingerprint;

  constructor(repository: WorkRepository, fingerprint: OperationFingerprint) {
    this.#repository = repository;
    this.#fingerprint = fingerprint;
  }

  async resume(workId: string): Promise<Work> {
    assertId(workId);
    const work = await this.#repository.loadCurrent(workId);
    if (!work || work.id !== workId) throw new EditorialError('NOT_FOUND', 'Obra não encontrada.');
    return work;
  }

  async #resultFor(id: string, operationId: string, digest: string, receipt: Receipt, replayed: boolean): Promise<EditorialResult> {
    if (receipt.operationId !== operationId || receipt.digest !== digest)
      throw new EditorialError('DUPLICATE_OPERATION', 'Este identificador já pertence a outra operação.');
    const work = await this.#repository.loadRevision(id, receipt.committedRevision);
    if (!work || work.id !== id || work.revision !== receipt.committedRevision)
      throw new EditorialError('INVALID_STATE', 'A versão registrada não está disponível. Recupere o armazenamento antes de tentar novamente.');
    return { work, replayed };
  }

  async execute(request: EditorialRequest): Promise<EditorialResult> {
    // Snapshot before any await: the caller cannot alter the authorized command
    // while a receipt or a digest is being retrieved.
    const canonical = canonicalJson(request);
    const saved = JSON.parse(canonical) as EditorialRequest;
    assertId(saved?.workId);
    assertId(saved.operationId);
    if (!saved.command || typeof saved.command !== 'object' ||
        (saved.expectedRevision !== null &&
          (!Number.isSafeInteger(saved.expectedRevision) || saved.expectedRevision < 0)))
      throw new EditorialError('INVALID_OPERATION', 'Operação editorial inválida.');
    // JSON is untrusted even when the TypeScript caller declares a discriminated union.
    const commandType: unknown = saved.command.type;
    if ((saved.expectedRevision === null) !== (commandType === 'createWork'))
      throw new EditorialError('INVALID_OPERATION', 'Criação e edição são operações distintas.');
    const digest = await this.#fingerprint.digest(canonical);
    if (!/^[a-f0-9]{64}$/.test(digest))
      throw new EditorialError('INVALID_STATE', 'Não foi possível identificar a operação com integridade.');
    const prior = await this.#repository.findReceipt(saved.workId, saved.operationId);
    if (prior) return this.#resultFor(saved.workId, saved.operationId, digest, prior, true);

    const current = await this.#repository.loadCurrent(saved.workId);
    let next: Work;
    if (saved.expectedRevision === null) {
      if (current) {
        const raced = await this.#repository.findReceipt(saved.workId, saved.operationId);
        if (raced) return this.#resultFor(saved.workId, saved.operationId, digest, raced, true);
        throw new EditorialError('CONFLICT', 'A obra já existe.');
      }
      next = createWork(saved.workId, saved.command.title);
    } else {
      if (!current || current.id !== saved.workId || current.revision !== saved.expectedRevision) {
        const raced = await this.#repository.findReceipt(saved.workId, saved.operationId);
        if (raced) return this.#resultFor(saved.workId, saved.operationId, digest, raced, true);
        throw new EditorialError('CONFLICT', 'A obra mudou. Reabra a última versão antes de continuar.');
      }
      if (current.revision >= Number.MAX_SAFE_INTEGER)
        throw new EditorialError('INVALID_STATE', 'O histórico excedeu o limite válido.');
      next = { ...applyEditorialCommand(current, saved.command), revision: current.revision + 1 };
    }
    const result = await this.#repository.commit({ workId: saved.workId, operationId: saved.operationId,
      digest, expectedRevision: saved.expectedRevision, next });
    if (result.kind === 'conflict') throw new EditorialError('CONFLICT', 'A obra mudou. Reabra a última versão antes de continuar.');
    if (result.kind === 'duplicateOperation') throw new EditorialError('DUPLICATE_OPERATION', 'Este identificador já pertence a outra operação.');
    return this.#resultFor(saved.workId, saved.operationId, digest, result.receipt, result.kind === 'replayed');
  }
}
