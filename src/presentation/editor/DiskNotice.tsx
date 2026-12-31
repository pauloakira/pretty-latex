type Props = {
  title: string;
  /** The disk changed under unsaved edits, or the file is gone from disk. */
  kind: "conflict" | "missing";
  onReload: () => void;
  onKeepMine: () => void;
};

/**
 * A strip above the editor when the file changed on disk under unsaved edits (Reload or
 * Keep mine), or was deleted or renamed (⌘S writes it back). A clean tab never shows it:
 * it just takes the new text.
 */
export function DiskNotice({ title, kind, onReload, onKeepMine }: Props) {
  if (kind === "missing") {
    return (
      <div className="disk-notice" role="alert">
        <span>
          <strong>{title}</strong> was deleted or moved on disk. <kbd>⌘S</kbd> saves it again.
        </span>
      </div>
    );
  }
  return (
    <div className="disk-notice" role="alert">
      <span>
        <strong>{title}</strong> changed on disk, and you have unsaved edits.
      </span>
      <span className="disk-notice-actions">
        <button type="button" className="disk-notice-button" onClick={onReload}>
          Reload
        </button>
        <button type="button" className="disk-notice-button" onClick={onKeepMine}>
          Keep mine
        </button>
      </span>
    </div>
  );
}
