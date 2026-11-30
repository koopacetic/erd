// Parses and analyzes metadata off the main thread, reporting each step.

import { type Evaluation, evaluate } from './lib/evaluate.ts';
import { infer } from './lib/infer.ts';
import { AUTO_ACCEPT, type Dataset, isAmbiguous, type Link, type PkGuess } from './lib/model.ts';
import { parseMetadata } from './lib/parse.ts';

export type WorkerIn = { text: string; pkOverrides?: Record<string, string[]>; ignoreDeclared?: boolean };
export interface ProgressInfo {
  stage: string;
  detail?: string;
  fraction?: number;
  /** Stages already finished, with how long each took. */
  done: string[];
}
export type WorkerOut =
  | ({ type: 'progress' } & ProgressInfo)
  | { type: 'error'; message: string }
  | {
      type: 'done';
      dataset: Dataset;
      pks: Map<string, PkGuess | null>;
      links: Link[];
      rowCount: number;
      format: string;
      ms: number;
      check?: Evaluation;
    };

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const t0 = performance.now();
  const done: string[] = [];
  let stage = '';
  let stageStart = performance.now();
  let lastPost = 0;
  // Post at most every 40 ms, but always on a stage change.
  const progress = (s: string, detail?: string, fraction?: number) => {
    const now = performance.now();
    if (s !== stage) {
      if (stage) done.push(`${stage} (${Math.max(1, Math.round(now - stageStart))} ms)`);
      stage = s;
      stageStart = now;
    } else if (now - lastPost < 40) return;
    lastPost = now;
    post({ type: 'progress', stage: s, detail, fraction, done: [...done] });
  };

  try {
    const { dataset, rowCount, format } = parseMetadata(e.data.text, progress);
    const { pks, links } = infer(dataset, { pkOverrides: e.data.pkOverrides, useDeclared: !e.data.ignoreDeclared, onProgress: progress });
    progress('Scoring link confidence', `${links.length.toLocaleString()} candidate links`);
    for (const l of links) {
      l.status = l.source === 'declared' || (l.confidence >= AUTO_ACCEPT && !isAmbiguous(l)) ? 'accepted' : 'pending';
    }
    // When constraints are declared, also infer as if they weren't and compare,
    // so the user can see what inference alone would find / miss.
    let check: Evaluation | undefined;
    if (dataset.declaredLinks.length || dataset.tables.some((t) => t.declaredPk.length)) {
      progress('Comparing inference with declared constraints', `${dataset.declaredLinks.length} declared FKs`);
      check = evaluate(dataset, infer(dataset, { useDeclared: false }));
    }
    post({ type: 'done', dataset, pks, links, rowCount, format, ms: performance.now() - t0, check });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
