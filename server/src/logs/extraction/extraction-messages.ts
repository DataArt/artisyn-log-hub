import type { LineFile } from '../body-blocks/line-source';
import type { ExtractionInputs, ExtractionOp } from './extraction-ops';

/** Server → thread. The next job is sent only after the answer to the previous one. */
export interface ExtractionRequest<K extends ExtractionOp = ExtractionOp> {
  op: K;
  file: LineFile;
  inputs: ExtractionInputs<K>;
}

/** Thread → server: any number of `progress`, then one `done` or `failed`. */
export type ExtractionReply =
  | { kind: 'progress'; lines: number }
  | { kind: 'done'; result: unknown }
  | { kind: 'failed'; error: Error };
