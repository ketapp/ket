/**
 * Claude's own wording for a limit on one of its models, read here so a
 * stop can name the model. The desktop's is `limits/claude.rs` in
 * `crates/ket-core`: change one and change the other.
 */

/** The model a one-model stop names, as Claude wrote it: `Fable`, from
 * "You've reached your Fable limit. …". Nothing when the words are not
 * those. */
export function spentModel(said: string): string | undefined {
  const named = /^You['’]ve reached your (.+?) limit/.exec(said.trim())?.[1]?.trim();
  return named === '' ? undefined : named;
}

/** Whether a session stopped by the one-model limit `said` names, and now
 * on `model` — an alias, as the desktop tells it — has moved off the model
 * that ran out, so nothing stops it any more. The desktop's `lifted`. */
export function movedOff(said: string, model: string): boolean {
  const spent = spentModel(said)?.toLowerCase();
  const on = model.toLowerCase();
  return spent !== undefined && on !== '' && !spent.includes(on) && !on.includes(spent);
}
