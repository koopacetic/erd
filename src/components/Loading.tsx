import type { ProgressInfo } from '../analyze.worker.ts';

/**
 * Spinner with a message. `overlay` covers the parent (which must be position: relative).
 * With `progress`, shows the current step, its detail, a progress bar and the finished steps.
 */
export function Loading({ message, overlay = false, progress }: { message?: string; overlay?: boolean; progress?: ProgressInfo }) {
  if (!progress) {
    return (
      <div className={overlay ? 'loading loading-overlay' : 'loading'} role="status" aria-live="polite">
        <div className="spinner" aria-hidden="true" />
        <span>{message}</span>
      </div>
    );
  }
  return (
    <div className={overlay ? 'loading loading-overlay' : 'loading'} role="status" aria-live="polite">
      <div className="progress-card">
        <div className="row">
          <div className="spinner" aria-hidden="true" />
          <strong>{progress.stage}…</strong>
        </div>
        {progress.detail && <div className="muted small progress-detail">{progress.detail}</div>}
        {progress.fraction !== undefined && (
          <div className="progress-bar" aria-hidden="true">
            <div style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
          </div>
        )}
        {progress.done.length > 0 && (
          <ul className="progress-done small">
            {progress.done.map((d) => (
              <li key={d}>
                <span className="ok">✓</span> {d}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
