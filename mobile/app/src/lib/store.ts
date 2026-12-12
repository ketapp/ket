// What the phone keeps, in the iOS Keychain / Android Keystore through
// SecureStore: its own key pair, and the hosts it has paired with. Each host
// is its own entry, because SecureStore is only promised to hold a couple of
// kilobytes per value.

import './polyfills';

import * as SecureStore from 'expo-secure-store';
import { type Keypair, type PairedHost, fromBase64Url, generateKeypair, keypairFrom, toBase64Url } from '@ket/remote';
import { addressKind } from './address-kind';
import { dialAddresses, normalizeHost } from './addresses';

const KEY = 'ket.phone.key';
/** The key pushed notices are sealed to — see lib/push.ts. The notification
 * extension reads it from the Keychain by this name to open them. */
const PUSH_KEY = 'ket.push.key';
const HOSTS = 'ket.hosts';
const hostEntry = (id: string) => `ket.host.${id}`;
const DESKTOP = 'ket.desktop';
const NOTIFY = 'ket.notify';
const LOCK = 'ket.lock';
const MERGE_WAYS = 'ket.mergeways';
const collapsedEntry = (host: string) => `ket.collapsed.${host}`;
const lastWorkEntry = (host: string) => `ket.lastwork.${host}`;
const hiddenEntry = (host: string) => `ket.hidden.${host}`;
const pinnedEntry = (host: string) => `ket.pinned.${host}`;
const blackoutEntry = (host: string) => `ket.blackout.${host}`;
/** Set once every entry has been moved to `KEYCHAIN`'s class. */
const UPGRADED = 'ket.keychain';
/** The theme's entries — see lib/theme.ts. */
const THEME_KEYS = ['ket.palette', 'ket.palette.reloadedAt'];

/** Readable from the first unlock after a restart, not only while unlocked.
 * The app keeps running for a moment after the phone locks — a redial, the
 * desktop list polled every few seconds — and under iOS's default class every
 * read then failed with "User interaction is not allowed". */
const KEYCHAIN: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

/** Moves entries written under the default class to `KEYCHAIN`'s. Writing an
 * existing entry keeps its class, so each is deleted and written again. Every
 * read and write waits for it, so none sees an entry in between; one that
 * fails, with the phone locked at launch, is tried again on the next. */
async function upgrade(): Promise<void> {
  if (await SecureStore.getItemAsync(UPGRADED)) return;
  const ids: string[] = JSON.parse((await SecureStore.getItemAsync(HOSTS)) ?? '[]');
  const keys = [
    KEY,
    HOSTS,
    DESKTOP,
    NOTIFY,
    LOCK,
    ...ids.flatMap((id) => [hostEntry(id), collapsedEntry(id), lastWorkEntry(id)]),
    ...THEME_KEYS,
  ];
  for (const key of keys) {
    const value = await SecureStore.getItemAsync(key);
    if (value === null) continue;
    await SecureStore.deleteItemAsync(key);
    await SecureStore.setItemAsync(key, value, KEYCHAIN);
  }
  await SecureStore.setItemAsync(UPGRADED, '1', KEYCHAIN);
}

let upgrading: Promise<void> | null = null;
function upgraded(): Promise<void> {
  upgrading ??= upgrade().catch((error: unknown) => {
    upgrading = null;
    throw error;
  });
  return upgrading;
}

async function get(key: string): Promise<string | null> {
  await upgraded();
  return SecureStore.getItemAsync(key);
}

async function set(key: string, value: string): Promise<void> {
  await upgraded();
  await SecureStore.setItemAsync(key, value, KEYCHAIN);
}

async function del(key: string): Promise<void> {
  await upgraded();
  await SecureStore.deleteItemAsync(key);
}

/** A paired host as the app lists it. */
export interface SavedHost {
  /** The host id, base64url: stable, and what routes use. */
  id: string;
  name: string;
  relay: string;
  /** Addresses most recently advertised by a 1.17 or newer host. */
  addresses?: string[];
  /** Addresses this phone's owner added. */
  manualAddresses?: string[];
  /** Address that most recently connected. */
  lastAddress?: string;
  hostPublic: string;
  pairedAt: number;
  /** Where the last session left off, for resuming. */
  cursor?: { epoch: string; seq: string };
}

/** This phone's key pair, made the first time it is asked for. */
export async function phoneKey(): Promise<Keypair> {
  const stored = await get(KEY);
  if (stored) return keypairFrom(fromBase64Url(stored));
  const keys = generateKeypair();
  await set(KEY, toBase64Url(keys.privateKey));
  return keys;
}

/** The key pair a desktop seals this phone's pushed notices to, made the
 * first time it is asked for: its own, so the pairing key is used for
 * nothing else. Kept in the class the rest is, readable after the first
 * unlock, which is when the notification extension needs it. */
export async function pushKey(): Promise<Keypair> {
  const stored = await get(PUSH_KEY);
  if (stored) return keypairFrom(fromBase64Url(stored));
  const keys = generateKeypair();
  await set(PUSH_KEY, toBase64Url(keys.privateKey));
  return keys;
}

/** Forgets the push key, so nothing already sealed to it opens here again. */
export async function forgetPushKey(): Promise<void> {
  await del(PUSH_KEY);
}

export async function listHosts(): Promise<SavedHost[]> {
  const ids: string[] = JSON.parse((await get(HOSTS)) ?? '[]');
  const hosts = await Promise.all(ids.map((id) => getHost(id)));
  return hosts.filter((h): h is SavedHost => h !== null);
}

export async function getHost(id: string): Promise<SavedHost | null> {
  const stored = await get(hostEntry(id));
  if (!stored) return null;
  const host = JSON.parse(stored) as SavedHost;
  const migrated = normalizeHost(host);
  if (!host.addresses || !host.manualAddresses) await set(hostEntry(id), JSON.stringify(migrated));
  return migrated;
}

export async function saveHost(host: SavedHost): Promise<void> {
  await set(hostEntry(host.id), JSON.stringify(normalizeHost(host)));
  const ids: string[] = JSON.parse((await get(HOSTS)) ?? '[]');
  if (!ids.includes(host.id)) {
    ids.push(host.id);
    await set(HOSTS, JSON.stringify(ids));
  }
}

export async function forgetHost(id: string): Promise<void> {
  await del(hostEntry(id));
  await del(collapsedEntry(id));
  await del(lastWorkEntry(id));
  await del(hiddenEntry(id));
  await del(pinnedEntry(id));
  await del(blackoutEntry(id));
  const ids: string[] = JSON.parse((await get(HOSTS)) ?? '[]');
  await set(HOSTS, JSON.stringify(ids.filter((i) => i !== id)));
}

/** The desktop last read or saved here, for a screen's first draw before the
 * Keychain answers; `undefined` before either. */
let desktop: string | null | undefined;

/** The desktop the Worktrees screen shows, when more than one is paired. */
export async function saveDesktop(id: string): Promise<void> {
  desktop = id;
  await set(DESKTOP, id);
}

export async function getDesktop(): Promise<string | null> {
  desktop = (await get(DESKTOP)) ?? null;
  return desktop;
}

/** The desktop as last read or saved, without asking the Keychain; `null`
 * before either. */
export function heldDesktop(): string | null {
  return desktop ?? null;
}

/** The projects folded on the Worktrees screen, per desktop. The phone's own:
 * the desktop's sidebar folds what fits a window, not what fits a phone. */
export async function saveCollapsed(host: string, projects: string[]): Promise<void> {
  await set(collapsedEntry(host), JSON.stringify(projects));
}

export async function getCollapsed(host: string): Promise<string[]> {
  return JSON.parse((await get(collapsedEntry(host))) ?? '[]') as string[];
}

/** The projects hidden from the Worktrees screen, and pinned to its top, per
 * desktop, by their keys (see `projectKey`). The phone's own: the desktop
 * lists every project, in its own order. */
export async function saveHiddenProjects(host: string, projects: string[]): Promise<void> {
  await set(hiddenEntry(host), JSON.stringify(projects));
}

export async function getHiddenProjects(host: string): Promise<string[]> {
  return JSON.parse((await get(hiddenEntry(host))) ?? '[]') as string[];
}

export async function savePinnedProjects(host: string, projects: string[]): Promise<void> {
  await set(pinnedEntry(host), JSON.stringify(projects));
}

export async function getPinnedProjects(host: string): Promise<string[]> {
  return JSON.parse((await get(pinnedEntry(host))) ?? '[]') as string[];
}

/** How each repository's pull requests merge from this phone at one press,
 * by `owner/name`: the phone's own, whichever desktop it merges through —
 * see lib/merge-ways.ts. */
export async function getMergeWays(): Promise<Record<string, string>> {
  return JSON.parse((await get(MERGE_WAYS)) ?? '{}') as Record<string, string>;
}

export async function saveMergeWays(ways: Record<string, string>): Promise<void> {
  await set(MERGE_WAYS, JSON.stringify(ways));
}

/** The project and agent New task last started work with on a desktop, so the
 * next task starts there too. An empty agent is the project's own. */
export interface LastWork {
  project: string;
  agent: string;
}

export async function saveLastWork(host: string, last: LastWork): Promise<void> {
  await set(lastWorkEntry(host), JSON.stringify(last));
}

export async function getLastWork(host: string): Promise<LastWork | null> {
  const stored = await get(lastWorkEntry(host));
  return stored ? (JSON.parse(stored) as LastWork) : null;
}

/** A desktop's blackout hours as it last said them — see lib/blackout.ts. */
export interface SavedBlackout {
  /** The blackouts that had not ended, soonest first: when each starts and
   * ends, in Unix milliseconds. */
  windows: [number, number][];
  /** The desktop let devices in until then; zero for not. */
  letInUntil: number;
  /** The days they start on, in the desktop's words: "Every day". */
  repeat: string;
}

/** Keeps `hours` as what `host` last said, or forgets them when `null`. */
export async function saveBlackout(host: string, hours: SavedBlackout | null): Promise<void> {
  if (hours) await set(blackoutEntry(host), JSON.stringify(hours));
  else await del(blackoutEntry(host));
}

/** What `host` last said its blackout hours were; `null` for none, or for
 * an entry that does not read as hours. */
export async function getBlackout(host: string): Promise<SavedBlackout | null> {
  const stored = await get(blackoutEntry(host));
  if (!stored) return null;
  try {
    const read = JSON.parse(stored) as Partial<SavedBlackout>;
    const windows = (Array.isArray(read.windows) ? read.windows : []).filter(
      (window): window is [number, number] =>
        Array.isArray(window) && window.length === 2 && window.every((at) => Number.isFinite(at)),
    );
    return {
      windows,
      letInUntil: Number.isFinite(read.letInUntil) ? Number(read.letInUntil) : 0,
      repeat: typeof read.repeat === 'string' ? read.repeat : '',
    };
  } catch {
    return null;
  }
}

/** Which notices the phone posts — see lib/notices.ts. */
export interface NotifyConfig {
  /** The switch over all of them. */
  on: boolean;
  /** An agent has stopped on a prompt. */
  waiting: boolean;
  /** An agent's task finished, or failed. */
  finished: boolean;
  /** A check failed on a worktree's pull request. */
  checks: boolean;
  /** An agent's plan ran out mid-task, or its limit has reset. */
  limits: boolean;
}

/** Off until it is turned on: that is when the phone asks to show them. */
export const DEFAULT_NOTIFY: NotifyConfig = {
  on: false,
  waiting: true,
  finished: true,
  checks: true,
  limits: true,
};

export async function getNotify(): Promise<NotifyConfig> {
  const stored = await get(NOTIFY);
  return stored ? { ...DEFAULT_NOTIFY, ...(JSON.parse(stored) as Partial<NotifyConfig>) } : DEFAULT_NOTIFY;
}

export async function saveNotify(config: NotifyConfig): Promise<void> {
  await set(NOTIFY, JSON.stringify(config));
}

/** The app lock — see lib/lock.ts. The PIN is kept only as a salted hash. */
export interface LockConfig {
  /** Salt and SHA-256 of the PIN, base64url and hex. */
  salt: string;
  hash: string;
  /** How long the app may sit in the background before it locks again. */
  afterMs: number;
  /** Wrong PINs in a row, and when the next try is allowed. */
  failures: number;
  waitUntil: number;
}

export async function getLock(): Promise<LockConfig | null> {
  const stored = await get(LOCK);
  return stored ? (JSON.parse(stored) as LockConfig) : null;
}

export async function saveLock(config: LockConfig | null): Promise<void> {
  if (config) await set(LOCK, JSON.stringify(config));
  else await del(LOCK);
}

/** The host as the protocol dials it: its addresses on the local network
 * first, so at home the phone stays off Tailscale and the relay. */
export function toPaired(host: SavedHost): PairedHost {
  const addresses = dialAddresses(host);
  return {
    hostId: fromBase64Url(host.id),
    hostPublic: fromBase64Url(host.hostPublic),
    relay: host.relay,
    addresses,
    preferred: addresses.filter((address) => addressKind(address) === 'local'),
  };
}
