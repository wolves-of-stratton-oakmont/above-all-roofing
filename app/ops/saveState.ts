/**
 * The control panel's form state — shared between the server action that
 * produces it and the client component that renders it.
 *
 * It lives in its own module because app/ops/actions.ts carries the "use server"
 * directive, and such a file may only export async functions. The initial-state
 * constant below is a plain object, so exporting it from there would make the
 * whole module fail to evaluate.
 */

export type SaveState = {
  status: "idle" | "saved" | "error";
  /** Sentence shown under the form. */
  message: string;
  /** Per-field messages, keyed by input name. */
  fieldErrors?: Record<string, string>;
  /** ISO timestamp of the save, so the UI can show "live since". */
  savedAt?: string;
  /** Server-side duration of the whole action, shown so slowness is measurable
   *  in the UI instead of being argued about. */
  timingMs?: number;
};

export const INITIAL_SAVE_STATE: SaveState = { status: "idle", message: "" };
