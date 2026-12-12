import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { ErrorCode, type Envelope } from '@ket/remote';
import { HostConnection } from './connection';
import type { SavedHost } from './store';

jest.mock('expo-device', () => ({ deviceName: 'test phone' }));
jest.mock('./store', () => ({
  phoneKey: jest.fn(),
  saveHost: jest.fn(),
  toPaired: jest.fn(),
}));
jest.mock('./version', () => ({ versionLabel: 'test' }));
jest.mock('@ket/remote', () => ({
  AnswerSchema: 'answer',
  ErrorCode: { UNSUPPORTED_VERSION: 1, NOT_CONTROLLER: 2, WOULD_LOSE_WORK: 8 },
  AddressCommentsSchema: 'addressComments',
  FixChecksSchema: 'fixChecks',
  MergePullRequestSchema: 'mergePullRequest',
  PullRequestSummary_State: { OPEN: 0, CLOSED: 1, MERGED: 2 },
  ReadyPullRequestSchema: 'readyPullRequest',
  ReopenPullRequestSchema: 'reopenPullRequest',
  PinWorktreeSchema: 'pinWorktree',
  RenameWorktreeSchema: 'renameWorktree',
  DeleteWorktreeSchema: 'deleteWorktree',
  UpdatePullRequestSchema: 'updatePullRequest',
  GetChangesSchema: 'getChanges',
  GetConversationSchema: 'getConversation',
  GetDiffSchema: 'getDiff',
  GetSnippetsSchema: 'getSnippets',
  InputSchema: 'input',
  Lease_Action: { ACQUIRE: 1, RENEW: 2, RELEASE: 3 },
  LeaseSchema: 'lease',
  ListDevicesSchema: 'listDevices',
  MergeWorktreeSchema: 'mergeWorktree',
  ResizeSchema: 'resize',
  RevokeDeviceSchema: 'revokeDevice',
  Signal_Kind: { INTERRUPT: 1 },
  SignalSchema: 'signal',
  StartWorkSchema: 'startWork',
  GetStartOptionsSchema: 'getStartOptions',
  StartSessionSchema: 'startSession',
  SubscribeSchema: 'subscribe',
  UnsubscribeSchema: 'unsubscribe',
  create: (_schema: string, value: object) => value,
  envelope: (requestId: bigint, payload: Envelope['payload']) => ({ requestId, payload, idempotencyKey: '' }),
  resume: jest.fn(),
  toBase64Url: (bytes: Uint8Array) => `key-${bytes[0]}`,
  validRelayUrl: (url: string) => /^wss?:\/\/[^/\s]+$/.test(url),
  utf8: (bytes: Uint8Array) => String.fromCharCode(...bytes),
}));

type RemoteStub = { send: jest.Mock<(message: Envelope) => void>; close: jest.Mock<() => void> };
type Internals = {
  remote: RemoteStub | null;
  nextRequest: bigint;
  pending: Map<bigint, { resolve: (reply: Envelope) => void; reject: (error: Error) => void }>;
  listeners: Set<(message: Envelope) => void>;
  changed: Set<() => void>;
  leases: Map<bigint, ReturnType<typeof setInterval>>;
  closed: boolean;
  backoff: number;
  wake: (() => void) | null;
  heard: number;
  redialing: boolean;
  foreground: (next: string) => void;
  notify: () => void;
  drawSnapshot: () => void;
  settleStarting: () => void;
  // What `state` is made from, set directly to stage a moment.
  snapshot: unknown;
  status: string;
  host: object;
};

const reply = (payload: { case: string; value?: unknown }): Envelope =>
  ({ requestId: 10n, seq: 0n, payload }) as unknown as Envelope;

let nextReply: Envelope;
let keys = 0;
let conn: HostConnection;
let inside: Internals;
let remote: RemoteStub;
let sent: Envelope[];

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    // A new key each time one is made, so a test can tell them apart.
    value: { getRandomValues: (bytes: Uint8Array) => (bytes.fill(++keys % 256), bytes) },
  });
  sent = [];
  nextReply = reply({ case: 'ack', value: {} });
  conn = Object.create(HostConnection.prototype) as HostConnection;
  inside = conn as unknown as Internals;
  remote = {
    close: jest.fn(),
    send: jest.fn((message: Envelope) => {
      sent.push(message);
      const response = { ...nextReply, requestId: message.requestId } as Envelope;
      void Promise.resolve().then(() => inside.pending.get(message.requestId)?.resolve(response));
    }),
  };
  Object.assign(inside, {
    remote,
    nextRequest: 10n,
    pending: new Map(),
    listeners: new Set(),
    changed: new Set(),
    leases: new Map(),
    settledQuestions: new Set(),
    closed: false,
    backoff: 8000,
    wake: null,
    watched: new Set(),
    backgroundedAt: null,
    heard: 0,
    snapshotDrawnAt: 0,
    snapshotDraw: null,
    redialing: false,
    appState: { remove: () => {} },
    snapshot: null,
    starting: [],
    asked: [],
  });
  Object.assign(conn, { host: { id: 'host' } as SavedHost, status: 'connected' });
});

afterEach(() => {
  conn.close();
  jest.useRealTimers();
});

describe('HostConnection requests', () => {
  test('binds a task after its starting row is gone and keeps the original terminal', async () => {
    await conn.startWork('project', 'fix it', 'codex');
    inside.snapshot = { projects: [{ id: 'project', worktrees: [{ id: 'new', branch: 'fix-it-k3f9', terminals: [] }] }] } as never;
    inside.settleStarting();
    expect(conn.state.starting).toEqual([]);
    expect(conn.state.asked[0].terminal).toBeUndefined();
    inside.snapshot = { projects: [{ id: 'project', worktrees: [{ id: 'new', branch: 'fix-it-k3f9', terminals: [{ id: 4n, agent: 'codex' }] }] }] } as never;
    inside.settleStarting();
    expect(conn.state.asked[0].terminal).toBe(4n);
    const opened = conn.state.asked[0].openedAt;
    inside.snapshot = { projects: [{ id: 'project', worktrees: [{ id: 'new', branch: 'fix-it-k3f9', terminals: [{ id: 5n, agent: 'codex' }] }] }] } as never;
    inside.settleStarting();
    expect(conn.state.asked[0]).toMatchObject({ terminal: 4n, openedAt: opened });
  });
  test('adds and removes a hand-entered address without changing the pairing URL', async () => {
    Object.assign(inside.host, { relay: 'ws://mac.local:7979', addresses: ['ws://mac.local:7979'] });
    await expect(conn.addAddress('https://bad.example')).rejects.toThrow('ws:// or wss://');
    await conn.addAddress('wss://vpn.example');
    expect(conn.state.host).toMatchObject({
      relay: 'ws://mac.local:7979',
      manualAddresses: ['wss://vpn.example'],
    });
    await conn.removeAddress('wss://vpn.example');
    expect(conn.state.host.manualAddresses).toEqual([]);
  });

  test('subscribes and unsubscribes', async () => {
    conn.subscribe(4n);
    conn.unsubscribe(4n);
    await Promise.resolve();
    expect(sent.map(({ payload }) => payload)).toEqual([
      { case: 'subscribe', value: { terminalId: 4n } },
      { case: 'unsubscribe', value: { terminalId: 4n } },
    ]);
  });

  test('takes, renews, and releases terminal control', async () => {
    await expect(conn.takeControl(4n)).resolves.toBe(true);
    expect(sent[0].idempotencyKey).toMatch(/^key-/);
    expect(inside.leases.has(4n)).toBe(true);

    nextReply = reply({ case: 'error', value: { code: 0, message: 'busy' } });
    await expect(conn.takeControl(5n)).resolves.toBe(false);

    conn.releaseControl(4n);
    await Promise.resolve();
    expect(inside.leases.has(4n)).toBe(false);
    expect(sent.at(-1)?.payload).toEqual({ case: 'lease', value: { terminalId: 4n, action: 3 } });
  });

  test('types bytes and drops its lease when control was lost', async () => {
    inside.leases.set(4n, setInterval(() => {}, 1000));
    nextReply = reply({ case: 'error', value: { code: ErrorCode.NOT_CONTROLLER, message: 'lost' } });
    await expect(conn.type(4n, 'hello')).resolves.toBe(false);
    expect(inside.leases.has(4n)).toBe(false);
    expect([...((sent[0].payload.value as { bytes: Uint8Array }).bytes)]).toEqual([104, 101, 108, 108, 111]);

    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.type(4n, 'ok')).resolves.toBe(true);
  });

  test('lists devices and rejects malformed replies', async () => {
    const devices = [{ id: 'phone' }];
    nextReply = reply({ case: 'devices', value: { devices } });
    await expect(conn.devices()).resolves.toBe(devices);
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.devices()).rejects.toThrow('did not list');
  });

  test('starts and merges work and fixes checks, returning host errors', async () => {
    await expect(conn.startWork('project', 'fix it', 'codex')).resolves.toBeNull();
    expect(sent[0].payload).toEqual({
      case: 'startWork',
      value: { projectId: 'project', prompt: 'fix it', agent: 'codex' },
    });
    // The desktop took it: a row stands in for the work until it arrives,
    // and the request is kept for the chat that follows it.
    expect(conn.state.starting).toEqual([
      { project: 'project', prompt: 'fix it', agent: 'codex', at: expect.any(Number), before: [] },
    ]);
    expect(conn.state.asked).toEqual(conn.state.starting);
    nextReply = reply({ case: 'error', value: { code: 0, message: 'ket is closed' } });
    await expect(conn.startWork('project', 'fix it')).resolves.toBe('ket is closed');
    expect(conn.state.starting).toHaveLength(1);
    // Given up on once it has taken too long to arrive.
    jest.advanceTimersByTime(120_100);
    expect(conn.state.starting).toEqual([]);
    await expect(conn.merge('tree')).resolves.toBe('ket is closed');
    await expect(conn.fixChecks('tree')).resolves.toEqual({ why: 'ket is closed' });
    expect(sent.at(-1)?.payload).toEqual({ case: 'fixChecks', value: { worktreeId: 'tree' } });
    nextReply = reply({ case: 'checksHandedOver', value: { starting: true } });
    await expect(conn.fixChecks('tree')).resolves.toEqual({ starting: true });
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.merge('tree')).resolves.toBeNull();
    nextReply = reply({ case: 'error', value: { code: 0, message: 'not mergeable' } });
    await expect(conn.mergePullRequest('tree', 2)).resolves.toBe('not mergeable');
    expect(sent.at(-1)?.payload).toEqual({ case: 'mergePullRequest', value: { worktreeId: 'tree', method: 2 } });
    nextReply = reply({ case: 'pullRequestMerged', value: { number: 17n, url: 'https://github.com/o/r/pull/17', method: 2 } });
    await expect(conn.mergePullRequest('tree', 2)).resolves.toBeNull();
    nextReply = reply({ case: 'pullRequestUpdated', value: { number: 17n } });
    await expect(conn.updatePullRequest('tree')).resolves.toBeNull();
    nextReply = reply({ case: 'pullRequestReadied', value: { number: 17n } });
    await expect(conn.readyPullRequest('tree')).resolves.toBeNull();
    nextReply = reply({ case: 'pullRequestReopened', value: { number: 17n } });
    await expect(conn.reopenPullRequest('tree')).resolves.toBeNull();
    nextReply = reply({ case: 'commentsHandedOver', value: { starting: false } });
    await expect(conn.addressComments('tree')).resolves.toEqual({ starting: false });
  });

  test('pins and deletes worktrees, returning the desktop’s refusals', async () => {
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.pinWorktree('tree', true)).resolves.toBeNull();
    expect(sent.at(-1)?.payload).toEqual({ case: 'pinWorktree', value: { worktreeId: 'tree', pinned: true } });
    nextReply = reply({ case: 'error', value: { code: 0, message: "the repository's own checkout can't be pinned" } });
    await expect(conn.pinWorktree('primary-p', true)).resolves.toBe("the repository's own checkout can't be pinned");

    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.renameWorktree('tree', 'Checkout flow')).resolves.toBeNull();
    expect(sent.at(-1)?.payload).toEqual({ case: 'renameWorktree', value: { worktreeId: 'tree', name: 'Checkout flow' } });
    nextReply = reply({ case: 'error', value: { code: 0, message: "the repository's own checkout can't be renamed" } });
    await expect(conn.renameWorktree('primary-p', 'Main')).resolves.toBe("the repository's own checkout can't be renamed");

    nextReply = reply({ case: 'error', value: { code: 8, message: 'it has uncommitted changes' } });
    await expect(conn.deleteWorktree('tree', false)).resolves.toEqual({ why: 'it has uncommitted changes', losesWork: true });
    nextReply = reply({ case: 'error', value: { code: 3, message: 'open ket on your Mac' } });
    await expect(conn.deleteWorktree('tree', false)).resolves.toEqual({ why: 'open ket on your Mac', losesWork: false });
    expect(sent.at(-1)?.payload).toEqual({ case: 'deleteWorktree', value: { worktreeId: 'tree', force: false } });
    nextReply = reply({ case: 'worktreeDeleted', value: { keptBranch: 'tree' } });
    await expect(conn.deleteWorktree('tree', true)).resolves.toEqual({ keptBranch: 'tree' });
    expect(sent.at(-1)?.payload).toEqual({ case: 'deleteWorktree', value: { worktreeId: 'tree', force: true } });
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.deleteWorktree('tree', false)).resolves.toEqual({ why: 'the desktop did not say how it went', losesWork: false });
  });

  test('sends explicit start choices and opens fresh sessions', async () => {
    await expect(conn.startWork('project', 'fix it', 'codex', { base: 'release', model: 'gpt-6.1-sol', effort: 'high' })).resolves.toBeNull();
    // Kept with the request, for asking again.
    expect(conn.state.asked.at(-1)?.choices).toEqual({ base: 'release', model: 'gpt-6.1-sol', effort: 'high' });
    expect(sent[0].payload).toEqual({ case: 'startWork', value: {
      projectId: 'project', prompt: 'fix it', agent: 'codex', base: 'release', model: 'gpt-6.1-sol', effort: 'high',
    } });
    nextReply = reply({ case: 'startOptions', value: { projectId: 'project', defaultBase: 'main', localBranches: ['main'] } });
    await expect(conn.startOptions('project')).resolves.toMatchObject({ defaultBase: 'main' });
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.startSession('tree', 'codex', 'review it', 'gpt-6.1-sol', 'high')).resolves.toBeNull();
    expect(sent.at(-1)?.payload).toEqual({ case: 'startSession', value: {
      worktreeId: 'tree', agent: 'codex', prompt: 'review it', model: 'gpt-6.1-sol', effort: 'high',
    } });
  });

  test('fixing checks asks again under the same key after the connection drops', async () => {
    // The first try's session ends before the desktop answers.
    remote.send.mockImplementationOnce((message: Envelope) => {
      sent.push(message);
      void Promise.resolve().then(() => inside.pending.get(message.requestId)?.reject(new Error('the connection to the desktop dropped')));
    });
    Object.assign(conn, { status: 'offline' });
    nextReply = reply({ case: 'checksHandedOver', value: { starting: false } });
    const fixed = conn.fixChecks('tree');
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    // Something else asked meanwhile gets a key of its own.
    void conn.merge('other').catch(() => {});
    // Welcomed again: the same ask, under the same key.
    Object.assign(conn, { status: 'connected' });
    inside.notify();
    await expect(fixed).resolves.toEqual({ starting: false });
    const tries = sent.filter((message) => message.payload.case === 'fixChecks');
    expect(tries).toHaveLength(2);
    expect(tries[1].idempotencyKey).toBe(tries[0].idempotencyKey);
    expect(tries[1].requestId).not.toBe(tries[0].requestId);
    const merge = sent.find((message) => message.payload.case === 'mergeWorktree');
    expect(merge?.idempotencyKey).not.toBe(tries[0].idempotencyKey);
  });

  test('reads changes and diffs, preserving host errors', async () => {
    const changes = { files: [] };
    nextReply = reply({ case: 'changes', value: changes });
    await expect(conn.changes('tree')).resolves.toBe(changes);
    nextReply = reply({ case: 'error', value: { code: 0, message: 'gone' } });
    await expect(conn.changes('tree')).rejects.toThrow('gone');
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.changes('tree')).rejects.toThrow('did not list');

    const diff = { text: 'patch' };
    nextReply = reply({ case: 'diff', value: diff });
    await expect(conn.diff('tree', 'file')).resolves.toBe(diff);
    nextReply = reply({ case: 'error', value: { code: 0, message: 'binary' } });
    await expect(conn.diff('tree', 'file')).rejects.toThrow('binary');
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.diff('tree', 'file')).rejects.toThrow('did not send');
  });

  test('reads snippets and conversations', async () => {
    const snippets = [{ name: 'review', body: 'Review this' }];
    nextReply = reply({ case: 'snippets', value: { snippets } });
    await expect(conn.snippets()).resolves.toBe(snippets);
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.snippets()).resolves.toEqual([]);

    const conversation = { turns: [], next: 2n };
    nextReply = reply({ case: 'conversation', value: conversation });
    await expect(conn.conversation(4n, 1n)).resolves.toBe(conversation);
    nextReply = reply({ case: 'error', value: { code: 0, message: 'gone' } });
    await expect(conn.conversation(4n, 1n)).rejects.toThrow('gone');
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.conversation(4n, 1n)).rejects.toThrow('did not send');
  });

  test('revokes devices and answers permissions', async () => {
    await expect(conn.revoke('phone')).resolves.toBeUndefined();
    nextReply = reply({ case: 'error', value: { code: 0, message: 'unknown' } });
    await expect(conn.revoke('phone')).rejects.toThrow('unknown');
    await expect(conn.answer({ id: 8n, terminalId: 4n }, 1)).resolves.toBe('unknown');
    nextReply = reply({ case: 'ack', value: {} });
    await expect(conn.answer({ id: 8n, terminalId: 4n }, 1)).resolves.toBeNull();
  });

  test('resizes and interrupts terminals', async () => {
    await expect(conn.resize(4n, 80, 24)).resolves.toBe(true);
    nextReply = reply({ case: 'error', value: { code: 0, message: 'busy' } });
    await expect(conn.resize(4n, 80, 24)).resolves.toBe(false);
    nextReply = reply({ case: 'ack', value: {} });
    conn.interrupt(4n);
    await Promise.resolve();
    expect(sent.at(-1)?.payload).toEqual({ case: 'signal', value: { terminalId: 4n, kind: 1 } });
  });

  test('rejects disconnected, thrown, and timed-out sends', async () => {
    inside.remote = null;
    await expect(conn.takeControl(1n)).rejects.toThrow('not connected');

    inside.remote = remote;
    remote.send.mockImplementationOnce(() => {
      throw new Error('socket closed');
    });
    await expect(conn.startWork('p', 'x')).rejects.toThrow('socket closed');

    remote.send.mockImplementationOnce(() => {});
    const timedOut = conn.startWork('p', 'x');
    const rejects = expect(timedOut).rejects.toThrow('no answer');
    await jest.advanceTimersByTimeAsync(10_000);
    await rejects;
  });

  test('manages listeners, retry, and close state', () => {
    const changed = jest.fn();
    const message = jest.fn();
    const offChanged = conn.onChange(changed);
    const offMessage = conn.onMessage(message);
    inside.notify();
    expect(changed).toHaveBeenCalledTimes(1);
    offChanged();
    offMessage();
    expect(inside.changed.size).toBe(0);
    expect(inside.listeners.size).toBe(0);

    const wake = jest.fn();
    inside.wake = wake;
    inside.status = 'offline';
    conn.retry();
    expect(remote.close).toHaveBeenCalled();
    expect(wake).toHaveBeenCalled();
    expect(inside.backoff).toBe(1000);

    conn.close();
    expect(inside.closed).toBe(true);
  });
});

describe('HostConnection coming back from the background', () => {
  /** The app put away for `ms`, then brought back. */
  const away = (ms: number) => {
    inside.foreground('background');
    jest.advanceTimersByTime(ms);
    inside.foreground('active');
  };

  test('keeps a session that answers, and dials nothing', async () => {
    away(60_000);
    expect(sent.map((message) => message.payload.case)).toEqual(['getSnippets']);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(remote.close).not.toHaveBeenCalled();
    expect(inside.redialing).toBe(false);
  });

  test('drops a session that says nothing, and dials again at once', async () => {
    remote.send.mockImplementation((message: Envelope) => {
      sent.push(message);
    });
    away(60_000);
    await jest.advanceTimersByTimeAsync(1_499);
    expect(remote.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(remote.close).toHaveBeenCalledTimes(1);
    expect(inside.redialing).toBe(true);
    expect(inside.backoff).toBe(0);
  });

  test('takes anything from the desktop as a session that works', async () => {
    remote.send.mockImplementation((message: Envelope) => {
      sent.push(message);
    });
    away(60_000);
    // A snapshot or a terminal's output, ahead of the answer: the session
    // loop counts every frame it reads.
    inside.heard += 1;
    await jest.advanceTimersByTimeAsync(5_000);
    expect(remote.close).not.toHaveBeenCalled();
  });

  test('drops a session whose socket has already failed', async () => {
    remote.send.mockImplementation(() => {
      throw new Error('the relay connection closed');
    });
    away(60_000);
    await jest.advanceTimersByTimeAsync(0);
    expect(remote.close).toHaveBeenCalledTimes(1);
    expect(inside.redialing).toBe(true);
  });

  test('a moment away asks nothing', async () => {
    away(2_000);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(sent).toEqual([]);
    expect(remote.close).not.toHaveBeenCalled();
  });

  test('a session still being dialled is dialled again, unasked', () => {
    inside.status = 'connecting';
    away(60_000);
    expect(sent).toEqual([]);
    expect(remote.close).toHaveBeenCalledTimes(1);
    expect(inside.redialing).toBe(true);
  });
});

describe('HostConnection drawing snapshots', () => {
  /** How many times screens were told to draw again. */
  const draws = () => {
    let count = 0;
    conn.onChange(() => (count += 1));
    return () => count;
  };

  test('draws one at the pace the desktop makes them, as it comes', () => {
    const drawn = draws();
    inside.drawSnapshot();
    expect(drawn()).toBe(1);
    jest.advanceTimersByTime(1_000);
    inside.drawSnapshot();
    expect(drawn()).toBe(2);
  });

  test('draws a run of them, as a session kept through the lock screen is handed, as one', () => {
    const drawn = draws();
    // Every snapshot from the time away, at once.
    for (let at = 0; at < 600; at += 1) inside.drawSnapshot();
    expect(drawn()).toBe(1);
    jest.advanceTimersByTime(249);
    expect(drawn()).toBe(1);
    // The last of them, the latest, is drawn after.
    jest.advanceTimersByTime(1);
    expect(drawn()).toBe(2);
    jest.advanceTimersByTime(5_000);
    expect(drawn()).toBe(2);
  });

  test('draws nothing once the connection is closed', () => {
    const drawn = draws();
    inside.drawSnapshot();
    inside.drawSnapshot();
    conn.close();
    jest.advanceTimersByTime(1_000);
    expect(drawn()).toBe(1);
  });
});
