import { useEffect, useRef, useState } from 'react';

/** "🔒 Runs locally" badge in the header; click (or hover) for a short explanation. */
export function PrivacyNote() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="privacy" ref={ref}>
      <button
        type="button"
        className="privacy-note"
        aria-expanded={open}
        aria-controls="privacy-pop"
        title="Your schema never leaves this browser. Click for details."
        onClick={() => setOpen(!open)}
      >
        🔒 Runs locally
      </button>
      {open && (
        <div className="privacy-pop" id="privacy-pop" role="dialog" aria-label="Privacy">
          <strong>Your metadata never leaves this browser.</strong>
          <ul>
            <li>
              <b>No network activity with your data.</b> Parsing, key inference, layout and exports all run on this page. There are no analytics,
              trackers or cookies. The only downloads are the app itself and its bundled sample files.
            </li>
            <li>
              <b>Nothing is saved unless you ask.</b> Ticking <em>“Save this ERD data in this browser”</em> on the Data page stores it in this
              browser's IndexedDB, so you can return to it later. <em>Clear saved data</em> removes it.
            </li>
            <li>
              <b>This tab remembers your diagram.</b> Which tables are selected is kept in session storage, so switching pages doesn't lose it. It
              disappears when the tab closes.
            </li>
            <li>
              <b>Theme choice.</b> Picking Light or Dark (instead of Auto) is remembered in this browser's localStorage. That's the only thing stored
              without asking.
            </li>
            <li>
              <b>Exports are local files.</b> PNG, Mermaid and JSON are created in the browser and downloaded directly.
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
