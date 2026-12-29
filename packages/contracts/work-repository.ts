import type { Work } from '../domain/model.ts';

export type Receipt = Readonly<{
  operationId: string;
  digest: string;
  committedRevision: number;
}>;

export type CommitRequest = Readonly<{
  workId: string;
  operationId: string;
  digest: string;
  expectedRevision: number | null;
  next: Work;
}>;

export type CommitResult =
  | Readonly<{ kind: 'committed'; receipt: Receipt }>
  | Readonly<{ kind: 'replayed'; receipt: Receipt }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'duplicateOperation' }>;

/**
 * Storage port. Native adapters must enforce these rules atomically:
 * - exact work identifier, one writer/CAS, compare previous revision (null=create);
 * - commit immutable revision + receipt together, no partial state;
 * - unique receipt per (workId, operationId), same digest replays, different rejects;
 * - readRevision retrieves the original committed snapshot, not a mutable alias;
 * - errors leave last committed version recoverable; do not retry uncertain writes
 *   automatically. Query the receipt to learn whether the same operation committed.
 *
 * Photo bytes are stored/verified by a separate native adapter before adding the
 * photo reference. A core reference is not proof that the image exists on disk.
 */
export interface WorkRepository {
  loadCurrent(workId: string): Promise<Work | null>;
  loadRevision(workId: string, revision: number): Promise<Work | null>;
  findReceipt(workId: string, operationId: string): Promise<Receipt | null>;
  commit(request: CommitRequest): Promise<CommitResult>;
}

/** Local SHA-256 over canonical UTF-8 JSON, never a remote service. */
export interface OperationFingerprint {
  digest(canonical: string): Promise<string>;
}
