// How large the phone draws its words: Settings › Text size. Like the
// colours in theme.ts, it is read once, synchronously, before any screen
// builds its styles — styles are made once, at load — so choosing another
// size keeps it and reloads the app to draw in it.
//
// Every font size and line height goes through `scaled`, the shared ones in
// `size` included. A mark drawn in letters (the splash, the horizon) and the
// terminal, whose face is sized to fit the desktop's columns, keep theirs.

import { reloadAppAsync } from 'expo';
import * as SecureStore from 'expo-secure-store';

/** The sizes, smallest first. Medium is the app as it was drawn before it
 * had a choice. */
export const TEXT_SIZES = [
  { key: 'small', label: 'Small', scale: 0.9 },
  { key: 'medium', label: 'Medium', scale: 1 },
  { key: 'large', label: 'Large', scale: 1.12 },
  { key: 'larger', label: 'Larger', scale: 1.25 },
  { key: 'boomer', label: 'Boomer', scale: 1.4 },
] as const;

export type TextSize = (typeof TEXT_SIZES)[number];

/** Where the choice is kept. */
const TEXT_SIZE_KEY = 'ket.textsize';

/** The Keychain class lib/store.ts writes with: readable after the first
 * unlock, so a launch in the background still draws at the right size. */
const KEYCHAIN: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

function kept(): TextSize {
  let saved: string | null = null;
  try {
    saved = SecureStore.getItem(TEXT_SIZE_KEY);
  } catch {
    // Unreadable: Medium.
  }
  return TEXT_SIZES.find((choice) => choice.key === saved) ?? TEXT_SIZES[1];
}

/** The size this launch draws in. */
export const textSize: TextSize = kept();

/** `points` of type at the chosen size, to the half point: a font size, a
 * line height, or room kept for a run of words. At Medium, `points`. */
export function scaled(points: number): number {
  return Math.round(points * textSize.scale * 2) / 2;
}

/** Keeps `key` and reloads the app to draw in it. */
export function chooseTextSize(key: TextSize['key']): void {
  if (key === textSize.key) return;
  try {
    SecureStore.setItem(TEXT_SIZE_KEY, key, KEYCHAIN);
  } catch {
    return;
  }
  void reloadAppAsync('the text size changed');
}
