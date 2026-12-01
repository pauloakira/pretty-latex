/** One open file in the title bar. */
export type Tab = {
  id: string;
  title: string;
  dirty: boolean;
  /** Shown as the tooltip; null for an unsaved new file. */
  path: string | null;
  /** The colour of the project it belongs to, when the window has several. */
  color?: string;
  /** The project's name, shown when another tab has the same title. */
  hint?: string;
};
