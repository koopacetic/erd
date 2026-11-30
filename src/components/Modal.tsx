import { type ReactNode, useEffect, useRef } from 'react';

interface Props {
  title: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}

/** Dialog over the page. Closes on Esc, backdrop click or the ✕ button. */
export function Modal({ title, onClose, actions, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click is a mouse shortcut; Esc and the ✕ button are the accessible ways to close.
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" ref={ref} tabIndex={-1}>
        <header className="modal-head">
          <h2>{title}</h2>
          <div className="row wrap">
            {actions}
            <button type="button" className="icon" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
