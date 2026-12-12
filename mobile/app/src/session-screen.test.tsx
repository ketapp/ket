import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { useEffect as mockUseEffect } from 'react';
import { Linking, StyleSheet } from 'react-native';
import Session, { Chat } from './app/session/[host]/[terminal]';

const mockRouter = { push: jest.fn(), replace: jest.fn() };
const mockConfirmIdentity = jest.fn(async (_reason: string) => true);
let mockConn: any;
let mockParams = { host: 'host', terminal: '7' };

jest.mock('expo-router', () => ({
  router: { push: (path: string) => mockRouter.push(path), replace: (path: string) => mockRouter.replace(path) },
  useFocusEffect: (callback: () => void) => mockUseEffect(callback, [callback]),
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@ket/remote', () => ({
  Activity: { QUIET: 0, RUNNING: 1, WORKING: 2, MERGING: 3, BLOCKED: 4, FAILED: 5 },
  Answer_Choice: { ALLOW_ONCE: 1, ALLOW_ALWAYS: 2, DENY: 3 },
  BackgroundSession_State: { STATE_UNSPECIFIED: 0, DONE: 1, WORKING: 2, NEEDS_YOU: 3 },
  SessionLimit_Scope: { SCOPE_UNSPECIFIED: 0, PLAN: 1, MODEL: 2 },
  SwitchDepth: { SWITCH_DEPTH_UNSPECIFIED: 0, TASK: 1, RECENT: 2, FULL: 3 },
  Turn_Kind: { USER: 1, ASSISTANT: 2, TOOL: 3 },
}));
jest.mock('./lib/hosts', () => ({ useHost: () => mockConn, useHostState: (conn: unknown) => conn }));
jest.mock('./components/FloatMenu', () => ({
  ...jest.requireActual<typeof import('./components/FloatMenu')>('./components/FloatMenu'),
  placeOf: (_view: unknown, then: (place: object) => void) => then({ x: 10, y: 200, width: 120, height: 40 }),
}));
jest.mock('./lib/lock', () => ({ confirmIdentity: (reason: string) => mockConfirmIdentity(reason) }));
// What a hold puts on the clipboard.
const mockCopied = jest.fn(async (_text: string) => true);
jest.mock('expo-clipboard', () => ({
  ...(jest.requireActual('expo-clipboard') as object),
  setStringAsync: (text: string) => mockCopied(text),
}));

// Photos as the pickers would hand them over, and a mic that hears what a
// test says.
const mockPhoto = { key: 1, name: 'IMG_1.jpg', uri: 'file:///IMG_1.jpg', image: true, bytes: new Uint8Array([1, 2, 3]) };
const mockFromPhotos = jest.fn(async (_room: number) => [mockPhoto]);
jest.mock('./lib/attach', () => ({
  ...(jest.requireActual('./lib/attach') as object),
  canPaste: async () => false,
  fromPhotos: (room: number) => mockFromPhotos(room),
}));
let mockEars: { onHeard(text: string): void; onLevel(level: number): void; onEnd(error?: string): void } | undefined;
const mockListen = jest.fn(async (_local: boolean, ears: NonNullable<typeof mockEars>) => {
  mockEars = ears;
  return { onDevice: true, stop: () => ears.onEnd(), abandon: () => {} };
});
jest.mock('./lib/voice', () => ({
  canDictate: true,
  listen: (local: boolean, ears: any) => mockListen(local, ears),
}));

const modes = {
  current: '',
  choices: [
    { id: 'default', label: 'Default', detail: 'Works as it goes' },
    { id: 'plan', label: 'Plan', detail: 'Plans first; changes nothing' },
  ],
};

const tree = (fields: object = {}) => ({
  id: 'tree', name: 'Tree', agent: 'codex', activity: 0, agentState: '', subagents: [], questions: [],
  terminals: [{ id: 7n, agent: 'codex', title: 'Codex', closed: false, modes }],
  ...fields,
});

const connection = (worktree = tree(), fields: object = {}) => ({
  host: { id: 'host', name: 'Studio Mac' },
  hostMinor: 12,
  status: 'connected',
  snapshot: { projects: [{ id: 'project', name: 'Project', color: '#fff', worktrees: [worktree] }] },
  conversation: jest.fn(async () => ({ supported: true, reason: '', fresh: true, session: 'one', next: 4n, queued: [], turns: [] })),
  snippets: jest.fn(async () => [{ name: 'Ship', body: 'ship it' }, { name: 'Blank', body: ' ' }]),
  takeControl: jest.fn(async () => true),
  type: jest.fn(async () => true),
  setMode: jest.fn(async () => true),
  sendFiles: jest.fn(async () => true),
  releaseControl: jest.fn(),
  answer: jest.fn(async () => null),
  onChange: jest.fn(() => () => {}),
  // A fake connection is its own state: what the screen draws from.
  id: 'host',
  starting: [],
  asked: [],
  get state(): object {
    return this;
  },
  ...fields,
});

// What was typed and not sent is kept per chat across screens; each test
// starts with none, or one test's draft hides the next one's chips.
let mockDrafts: Record<string, { text: string; where: string }> = {};
jest.mock('./lib/drafts', () => ({
  draftFor: (key: string, where: string) => (mockDrafts[key]?.where === where ? mockDrafts[key].text : ''),
  keepDraft: (key: string, where: string, text: string) => {
    if (text.trim()) mockDrafts[key] = { text, where };
    else delete mockDrafts[key];
  },
}));

beforeEach(() => {
  mockDrafts = {};
  jest.clearAllMocks();
  mockConfirmIdentity.mockResolvedValue(true);
  mockConn = connection();
  mockParams = { host: 'host', terminal: '7' };
});

describe('Session', () => {
  test('draws only the turns near the screen of a long conversation', async () => {
    const turns = Array.from({ length: 60 }, (_, n) => ({ kind: 2, text: `Turn ${(n + 1).toString()}` }));
    mockConn = connection(tree(), {
      conversation: jest.fn(async () => ({ supported: true, reason: '', fresh: true, session: 'long', next: 60n, queued: [], turns })),
    });
    const view = await render(<Session />);
    await waitFor(() => expect(view.queryAllByText(/^Turn \d+$/).length).toBeGreaterThan(0));
    // Only those near the screen. Which ones is the list's: jest has no
    // scrolling, so not the newest it opens on in the app.
    expect(view.queryAllByText(/^Turn \d+$/).length).toBeLessThan(60);
    await view.unmount();
  });

  test('picks a mode from the pill in the bar without leaving chat or sending a message', async () => {
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Mode. Change it'));
    expect(mockConn.setMode).not.toHaveBeenCalled();
    await fireEvent.press(view.getByLabelText('Plan'));
    await waitFor(() => expect(mockConn.setMode).toHaveBeenCalledWith(7n, 'plan'));
    expect(mockConn.takeControl).toHaveBeenCalledWith(7n);
    expect(mockConn.type).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
    await waitFor(() => expect(view.getByText('Switched to Plan.')).toBeTruthy());
    expect(view.queryByLabelText('Plan')).toBeNull();
    await view.unmount();
  });

  test('names the mode the agent is in on the pill, and ticks it in the menu', async () => {
    mockConn = connection(
      tree({ agent: 'claude', terminals: [{ id: 7n, agent: 'claude', closed: false, modes: { ...modes, current: 'plan' } }] }),
    );
    const view = await render(<Session />);
    expect(view.getByLabelText('Mode: Plan. Change it')).toBeTruthy();
    expect(view.getByText('Plan')).toBeTruthy();
    await view.unmount();
  });

  test('keeps chat open when switching mode cannot take control', async () => {
    mockConn.takeControl.mockResolvedValue(false);
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Mode. Change it'));
    await fireEvent.press(view.getByLabelText('Plan'));
    await waitFor(() => expect(view.getByText('Another device is typing in this terminal.')).toBeTruthy());
    expect(mockConn.setMode).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
    await view.unmount();
  });

  // The model and effort (1.26): the pill names them and opens the session
  // sheet; a pick goes to the desktop as SetModel under control.
  const settings = (fields: object = {}) => ({
    model: 'opus',
    effort: 'high',
    models: [
      { id: 'fable', label: 'Fable' },
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
      { id: 'haiku', label: 'Haiku' },
    ],
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
      { id: 'xhigh', label: 'Extra high' },
    ],
    savesDefault: true,
    ...fields,
  });
  const claudeWith = (fields: object = {}, worktree: object = {}) =>
    connection(
      tree({
        agent: 'claude',
        terminals: [{ id: 7n, agent: 'claude', title: 'Claude', closed: false, modes, settings: settings(fields) }],
        ...worktree,
      }),
      { setModel: jest.fn(async () => true) },
    );

  test('names the model and effort on the pill, and switches the model from its sheet', async () => {
    mockConn = claudeWith();
    const view = await render(<Session />);
    expect(view.getByText('Opus · High')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Opus, High. Change them'));
    expect(view.getByText('Model')).toBeTruthy();
    expect(mockConn.setModel).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText('Sonnet'));
    await waitFor(() => expect(mockConn.setModel).toHaveBeenCalledWith(7n, 'sonnet', ''));
    expect(mockConn.takeControl).toHaveBeenCalledWith(7n);
    expect(mockConn.type).not.toHaveBeenCalled();
    expect(mockConn.setMode).not.toHaveBeenCalled();
    // Said in the sheet, and in the chat's note under it for after it closes.
    await waitFor(() => expect(within(view.getByLabelText('Claude settings')).getByText('Switched to Sonnet.')).toBeTruthy());
    expect(view.getAllByText('Switched to Sonnet.')).toHaveLength(2);
    // The pick stands in on the pill until the snapshot reports it.
    expect(view.getByText('Sonnet · High')).toBeTruthy();
    await view.unmount();
  });

  test("a pick stands in only until the snapshot moves, never over the Mac's next change", async () => {
    mockConn = claudeWith();
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Opus, High. Change them'));
    await fireEvent.press(view.getByText('Sonnet'));
    await waitFor(() => expect(view.getByText('Sonnet · High')).toBeTruthy());
    // The snapshot reports the pick, then the Mac switches back.
    mockConn.snapshot = claudeWith({ model: 'sonnet' }).snapshot;
    await view.rerender(<Session />);
    expect(view.getByText('Sonnet · High')).toBeTruthy();
    mockConn.snapshot = claudeWith({ model: 'opus' }).snapshot;
    await view.rerender(<Session />);
    expect(view.getByText('Opus · High')).toBeTruthy();
    await view.unmount();
  });

  test('switches the effort alone, and a mode from the same sheet', async () => {
    mockConn = claudeWith();
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Opus, High. Change them'));
    await fireEvent.press(view.getByLabelText('Extra high'));
    await waitFor(() => expect(mockConn.setModel).toHaveBeenCalledWith(7n, '', 'xhigh'));
    await waitFor(() => expect(within(view.getByLabelText('Claude settings')).getByText('Switched to Extra high.')).toBeTruthy());
    await fireEvent.press(view.getByLabelText('Plan'));
    await waitFor(() => expect(mockConn.setMode).toHaveBeenCalledWith(7n, 'plan'));
    await view.unmount();
  });

  test("says why the desktop refused a model, in the agent's own words", async () => {
    mockConn = claudeWith();
    mockConn.setModel.mockRejectedValue(new Error('Effort not supported for Haiku'));
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Opus, High. Change them'));
    await fireEvent.press(view.getByText('Haiku'));
    await waitFor(() =>
      expect(within(view.getByLabelText('Claude settings')).getByText('Not switched: Effort not supported for Haiku')).toBeTruthy(),
    );
    // Nothing stands in for a refused pick.
    expect(view.getByText('Opus · High')).toBeTruthy();
    await view.unmount();
  });

  test('opens the sheet while the agent works, but holds every pick', async () => {
    mockConn = claudeWith({}, { activity: 2 });
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Opus, High. Change them'));
    expect(view.getByText("Claude is working. These can change once it's done.")).toBeTruthy();
    await fireEvent.press(view.getByText('Sonnet'));
    expect(mockConn.setModel).not.toHaveBeenCalled();
    await view.unmount();
  });

  test('shows the model alone while the effort is unknown, and Mode before either is', async () => {
    mockConn = claudeWith({ effort: '' });
    let view = await render(<Session />);
    expect(view.getByText('Opus')).toBeTruthy();
    await view.unmount();
    mockConn = claudeWith({ model: '', effort: '' });
    view = await render(<Session />);
    expect(view.getByText('Mode')).toBeTruthy();
    await view.unmount();
  });

  test('does not switch mode while the agent is working', async () => {
    mockConn = connection(tree({ activity: 2 }));
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Mode. Change it'));
    expect(view.queryByLabelText('Plan')).toBeNull();
    expect(mockConn.setMode).not.toHaveBeenCalled();
    await view.unmount();
  });

  test('shows no mode pill for an agent without modes', async () => {
    mockConn = connection(tree({ agent: 'grok', terminals: [{ id: 7n, agent: 'grok', closed: false }] }));
    const view = await render(<Session />);
    expect(view.queryByLabelText(/^Mode/)).toBeNull();
    await view.unmount();
  });

  test('renders transcript, markdown, working state, queue, and replies', async () => {
    mockConn = connection(tree({ activity: 2, agentState: 'Running checks' }), {
      conversation: jest.fn(async () => ({
        supported: true,
        reason: '',
        fresh: true,
        session: 'one',
        next: 4n,
        queued: ['queued request'],
        turns: [
          { kind: 1, text: 'User says https://example.com.' },
          { kind: 3, text: 'Read file' },
          { kind: 2, text: '# Result\n**strong** and *emphasis* with `code`\n```ts\nconst ok = true;\n```' },
        ],
      })),
    });
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const view = await render(<Session />);
    // A lone tool call shuts under its count, like a run of them.
    await waitFor(() => expect(view.getByLabelText('1 tool call')).toBeTruthy());
    expect(view.queryByText('Read file')).toBeNull();
    expect(view.getByText('queued request')).toBeTruthy();
    expect(view.getByLabelText(/queued request.*Queued/)).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Codex is working: Running checks. Show details'));
    expect(view.getByText('Running checks')).toBeTruthy();
    expect(view.getByText('const ok = true;')).toBeTruthy();
    // The chips fold away while the agent works.
    expect(view.queryByText('Ship')).toBeNull();
    expect(view.queryByText('Blank')).toBeNull();
    await fireEvent.press(view.getByText('https://example.com'));
    expect(open).toHaveBeenCalledWith('https://example.com');
    await fireEvent.press(view.getByLabelText('Open the terminal'));
    await fireEvent.press(view.getByLabelText('The worktree'));
    expect(mockRouter.push.mock.calls).toEqual(expect.arrayContaining([
      ['/terminal/host/7'], ['/worktree/host/tree'],
    ]));
    await view.unmount();
  });

  test('a program busy in another tab does not show the agent working here, where the agent starting does', async () => {
    // npm start in a shell beside Codex at rest: busy, and the host names no agent.
    mockConn = connection(
      tree({
        activity: 1,
        agent: '',
        terminals: [
          { id: 7n, agent: 'codex', title: 'Codex', closed: false, modes },
          { id: 8n, agent: '', title: '', closed: false },
        ],
      }),
    );
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText(/^Nothing in this session yet/)).toBeTruthy());
    expect(view.queryByText('busy')).toBeNull();
    expect(view.queryByLabelText(/is working/)).toBeNull();
    await view.unmount();

    // Codex starting up lights the same, but the host names it: its own.
    mockConn = connection(tree({ activity: 1, agent: 'codex', agentState: 'starting' }));
    const starting = await render(<Session />);
    await waitFor(() => expect(starting.getByLabelText(/^Codex is working: Starting/)).toBeTruthy());
    // The header no longer carries a state word: the chat says it.
    expect(starting.queryByText('busy')).toBeNull();
    await starting.unmount();
  });

  test('a failed agent says so in the note under the header, and takes it back once it is not', async () => {
    const failure = 'Codex failed. Open the terminal to see why.';
    mockConn = connection(tree({ activity: 5 }));
    const view = await render(<Session />);
    // A chat that has already failed says so as it opens.
    await waitFor(() => expect(view.getByText(failure)).toBeTruthy());
    expect(view.queryByText('failed')).toBeNull();
    // Working again: the note is no longer so, and goes.
    mockConn.snapshot = connection(tree({ activity: 2 })).snapshot;
    await view.rerender(<Session />);
    await waitFor(() => expect(view.queryByText(failure)).toBeNull());
    // Failing again says it again; a tap puts it away, and it stays away.
    mockConn.snapshot = connection(tree({ activity: 5 })).snapshot;
    await view.rerender(<Session />);
    await waitFor(() => expect(view.getByText(failure)).toBeTruthy());
    await fireEvent.press(view.getByText(failure));
    await waitFor(() => expect(view.queryByText(failure)).toBeNull());
    await view.rerender(<Session />);
    expect(view.queryByText(failure)).toBeNull();
    await view.unmount();
  });

  // The desktop's snippets, asked as the real connection answers: refused
  // until it is up.
  const snippetsWhenUp = (names: string[]) =>
    jest.fn(async () => {
      if (mockConn.status !== 'connected') throw new Error('not connected');
      return names.map((name) => ({ name, body: `${name} body` }));
    });

  test('a chat opened while the connection is still dialling shows the snippets once it is up', async () => {
    mockConn = connection(tree(), { status: 'connecting', snippets: snippetsWhenUp(['Ship']) });
    const view = await render(<Session />);
    expect(view.queryByLabelText('Send Ship')).toBeNull();
    mockConn.status = 'connected';
    await view.rerender(<Session />);
    await waitFor(() => expect(view.getByLabelText('Send Ship')).toBeTruthy());
    await view.unmount();
  });

  test('the snippets are asked again on a reconnect, not on every new snapshot', async () => {
    mockConn = connection(tree(), { snippets: snippetsWhenUp(['Ship']) });
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByLabelText('Send Ship')).toBeTruthy());
    mockConn.snapshot = connection(tree({ name: 'Renamed' })).snapshot;
    await view.rerender(<Session />);
    expect(mockConn.snippets).toHaveBeenCalledTimes(1);
    // Down and up again: the list as the Mac has it now.
    mockConn.snippets = snippetsWhenUp(['Review']);
    mockConn.status = 'offline';
    await view.rerender(<Session />);
    mockConn.status = 'connected';
    await view.rerender(<Session />);
    await waitFor(() => expect(view.getByLabelText('Send Review')).toBeTruthy());
    expect(mockConn.snippets).toHaveBeenCalledTimes(1);
    expect(view.queryByLabelText('Send Ship')).toBeNull();
    await view.unmount();
  });

  test.each([
    ['opencode:ollama/huihui_ai/qwen3-abliterated:30b-a3b-instruct-2507-q4_K_M', 'qwen'],
    ['ollama:huihui_ai/llama3.2:latest', 'llama3.2'],
    ['opencode:ollama/vendor/extraordinarily-long-model-name:latest', 'extraordinarily…'],
  ])('uses a short composer placeholder for %s', async (agent, label) => {
    mockConn = connection(tree({ agent, terminals: [{ id: 7n, agent, closed: false }] }));
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByPlaceholderText(`Message ${label}`)).toBeTruthy());
    await view.unmount();
  });

  test('clears a Codex conversation from the slash menu and keeps the chat open', async () => {
    mockParams = { host: 'codex-clear', terminal: '7' };
    const conversation = jest.fn(async () => ({
      supported: true, reason: '', fresh: true, session: 'old', next: 1n, queued: [],
      turns: [{ kind: 2, text: 'Previous answer' }],
    }));
    mockConn = connection(tree(), { conversation });
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('Previous answer')).toBeTruthy());
    await fireEvent.press(view.getByLabelText('Commands'));
    expect(view.queryByText('/new')).toBeNull();
    await fireEvent.press(view.getByText('/clear'));
    await waitFor(() => expect(mockConn.type.mock.calls).toEqual([[7n, '/clear'], [7n, '\r']]));
    expect(view.queryByText('/clear')).toBeNull();
    expect(mockRouter.push).not.toHaveBeenCalled();

    conversation.mockResolvedValue({ supported: true, reason: '', fresh: true, session: 'new', next: 0n, queued: [], turns: [] });
    await waitFor(() => expect(view.queryByText('Previous answer')).toBeNull(), { timeout: 3000 });
    await fireEvent.changeText(view.getByPlaceholderText('Message Codex'), 'A fresh question');
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.type.mock.calls.slice(-2)).toEqual([[7n, 'A fresh question'], [7n, '\r']]));
    await view.unmount();
  });

  test('Send stays above the slash menu backdrop and sends the draft in one press', async () => {
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Commands'));
    const input = view.getByPlaceholderText('Message Codex');
    await fireEvent.changeText(input, '/status');
    const send = view.getByLabelText('Send');
    const backdrop = view.getByLabelText('Close menu');
    // Jest dispatches directly to the button, so check the native stacking too.
    expect(StyleSheet.flatten(send.props.style).zIndex).toBeGreaterThan(StyleSheet.flatten(backdrop.props.style).zIndex);
    await fireEvent.press(send);
    await waitFor(() => expect(mockConn.type.mock.calls).toEqual([[7n, '/status'], [7n, '\r']]));
    expect(view.queryByLabelText('Close menu')).toBeNull();
    await view.unmount();
  });

  test('a session its plan stopped puts up the warm sheet once, and a line in the composer brings it back', async () => {
    const resets = Date.now() + 2 * 60 * 60 * 1000 + 5 * 60 * 1000 + 30_000;
    const limit = { scope: 1, window: 1, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: BigInt(resets), said: '' };
    const stopped = tree({ asleep: [], terminals: [{ id: 7n, agent: 'codex', title: 'Codex', closed: false, modes, limit }] });
    mockConn = connection(stopped, { hostMinor: 38 });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['codex', 'claude'], usage: [] };
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('Out of usage')).toBeTruthy());
    expect(view.getByText('Codex has reached its usage limit and resets in 2 hours 6 minutes.')).toBeTruthy();
    // No composer while the session cannot take a message.
    expect(view.queryByPlaceholderText(/Message/)).toBeNull();

    await fireEvent.press(view.getByText('Wait for it'));
    await waitFor(() => expect(view.queryByText('Out of usage')).toBeNull());
    expect(view.getByText('Usage limit reached')).toBeTruthy();
    expect(view.getByText('Resets in 2 h 6 min')).toBeTruthy();

    await fireEvent.press(view.getByLabelText(/Usage limit reached/));
    await waitFor(() => expect(view.getByText('Out of usage')).toBeTruthy());
    await view.unmount();

    // A desktop from before 1.38 sends no limit to read.
    mockConn = connection(stopped, { hostMinor: 37 });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['codex', 'claude'], usage: [] };
    const older = await render(<Session />);
    await waitFor(() => expect(older.queryByText('Usage limit reached')).toBeNull());
    expect(older.queryByText('Out of usage')).toBeNull();
    await older.unmount();
  });

  test('a stop that names no reset keeps the composer under its line, to try again', async () => {
    const limit = { scope: 1, window: 0, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: 0n, said: '' };
    const stopped = tree({ asleep: [], terminals: [{ id: 7n, agent: 'grok', title: 'Grok', closed: false, modes, limit }] });
    mockConn = connection(stopped, { hostMinor: 38 });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['grok'], usage: [] };
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('Out of usage')).toBeTruthy());
    await fireEvent.press(view.getByText('Wait for it'));
    await waitFor(() => expect(view.queryByText('Out of usage')).toBeNull());
    // The composer stays, so the stop is the note over the chat.
    expect(view.getByText('Usage limit reached.')).toBeTruthy();
    expect(view.getByPlaceholderText(/Message/)).toBeTruthy();
    await view.unmount();
  });

  test('a stop at one model\'s limit keeps the composer under its line, to try another model', async () => {
    const limit = { scope: 2, window: 0, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: BigInt(Date.now() + 3_600_000), said: '' };
    const stopped = tree({ asleep: [], terminals: [{ id: 7n, agent: 'claude', title: 'Claude', closed: false, modes, limit }] });
    mockConn = connection(stopped, { hostMinor: 38 });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['claude'], usage: [] };
    const view = await render(<Session />);
    // A model's stop is named for the model; this one's agent said none.
    await waitFor(() => expect(view.getByText('Model limit reached')).toBeTruthy());
    await fireEvent.press(view.getByText('Wait for it'));
    await waitFor(() => expect(view.queryByText('Model limit reached')).toBeNull());
    expect(view.getByText('Model limit reached. Switch model to carry on.')).toBeTruthy();
    expect(view.getByPlaceholderText(/Message/)).toBeTruthy();
    await view.unmount();
  });

  test('Use Claude shows what Claude will be told before anything goes, then follows Claude into its chat', async () => {
    const limit = { scope: 1, window: 1, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: BigInt(Date.now() + 3_600_000), said: '' };
    const stopped = tree({ asleep: [], terminals: [{ id: 7n, agent: 'codex', title: 'Codex', closed: false, modes, limit }] });
    const previewSwitch = jest.fn(async (_terminal: bigint, agent: string, depth: number) => ({
      terminalId: 7n,
      text: `Codex was working on a task. Depth ${depth.toString()} for ${agent}.`,
      turns: 3,
      approxTokens: 1200,
      session: 'rollout-1',
    }));
    const switchAgent = jest.fn(async (..._args: unknown[]) => ({ terminalId: 9n }));
    mockConn = connection(stopped, { hostMinor: 39, previewSwitch, switchAgent, awaitTerminal: jest.fn(async () => {}) });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['codex', 'claude', 'opencode'], usage: [] };
    const view = await render(<Session />);
    // On the sheet, and on the line in the composer's place under it.
    await waitFor(() => expect(view.getAllByText('Use Claude')).toHaveLength(2));

    await fireEvent.press(view.getAllByText('Use Claude')[1]!);
    await waitFor(() => expect(view.getByText('Codex was working on a task. Depth 2 for claude.')).toBeTruthy());
    expect(view.getByText('Continue with…')).toBeTruthy();
    expect(view.getByText('about 1,200 tokens')).toBeTruthy();
    expect(switchAgent).not.toHaveBeenCalled();
    // A snapshot while it is up asks nothing again.
    mockConn.snapshot = { ...mockConn.snapshot };
    await view.rerender(<Session />);
    expect(previewSwitch).toHaveBeenCalledTimes(1);

    // Everything, then OpenCode instead: each asked for afresh.
    await fireEvent.press(view.getByText('Everything'));
    await waitFor(() => expect(view.getByText('Codex was working on a task. Depth 3 for claude.')).toBeTruthy());
    await fireEvent.press(view.getByLabelText('OpenCode'));
    await waitFor(() => expect(view.getByText('Codex was working on a task. Depth 3 for opencode.')).toBeTruthy());
    await fireEvent.press(view.getByText('In a new chat beside it'));

    await fireEvent.press(view.getByText('Send to OpenCode'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/session/host/9'));
    expect(switchAgent).toHaveBeenCalledWith(7n, 'opencode', 'Codex was working on a task. Depth 3 for opencode.', true, 'rollout-1');
    expect(previewSwitch).toHaveBeenCalledTimes(3);
    await view.unmount();
  });

  test('a hand-over carries what was being written to the new chat, not into the brief', async () => {
    const limit = { scope: 1, window: 0, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: 0n, said: '' };
    const stopped = tree({
      asleep: [],
      terminals: [
        { id: 7n, agent: 'codex', title: 'Codex', closed: false, modes, limit },
        { id: 9n, agent: 'claude', title: 'Claude', closed: false, modes },
      ],
    });
    const switchAgent = jest.fn(async (..._args: unknown[]) => ({ terminalId: 9n }));
    mockConn = connection(stopped, {
      hostMinor: 39,
      previewSwitch: jest.fn(async () => ({ terminalId: 7n, text: 'The brief.', turns: 1, approxTokens: 3, session: 's1' })),
      switchAgent,
      awaitTerminal: jest.fn(async () => {}),
    });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['codex', 'claude'], usage: [] };
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('Wait for it')).toBeTruthy());
    await fireEvent.press(view.getByText('Wait for it'));
    await fireEvent.changeText(view.getByPlaceholderText(/Message/), 'half a thought');
    await fireEvent.press(view.getAllByText('Use Claude')[0]!);
    await waitFor(() => expect(view.getByText('The brief.')).toBeTruthy());
    await fireEvent.press(view.getByText('Send to Claude'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/session/host/9'));
    expect(switchAgent).toHaveBeenCalledWith(7n, 'claude', 'The brief.', false, 's1');
    await view.unmount();
    mockParams = { host: 'host', terminal: '9' };
    const next = await render(<Session />);
    expect(next.getByPlaceholderText(/Message/).props.value).toBe('half a thought');
    await next.unmount();
  });

  test('a hand-over the Mac refuses says why in the sheet, and the chat stays', async () => {
    const limit = { scope: 1, window: 1, sinceMs: BigInt(Date.now() - 60_000), resetsAtMs: BigInt(Date.now() + 3_600_000), said: '' };
    const stopped = tree({ asleep: [], terminals: [{ id: 7n, agent: 'codex', title: 'Codex', closed: false, modes, limit }] });
    mockConn = connection(stopped, {
      hostMinor: 39,
      previewSwitch: jest.fn(async () => ({ terminalId: 7n, text: 'The brief.', turns: 1, approxTokens: 3, session: 's1' })),
      switchAgent: jest.fn(async () => ({ why: "it hadn't started: its tab is at a shell prompt" })),
    });
    mockConn.snapshot = { ...mockConn.snapshot, agents: ['codex', 'claude'], usage: [] };
    const view = await render(<Session />);
    // From the line in the composer's place, straight to the hand-over.
    await waitFor(() => expect(view.getByText('Wait for it')).toBeTruthy());
    await fireEvent.press(view.getByText('Wait for it'));
    await waitFor(() => expect(view.getByText('Usage limit reached')).toBeTruthy());
    // The line's own button, first on the screen.
    await fireEvent.press(view.getAllByText('Use Claude')[0]!);
    await waitFor(() => expect(view.getByText('The brief.')).toBeTruthy());
    await fireEvent.press(view.getByText('Send to Claude'));
    await waitFor(() => expect(view.getByText("it hadn't started: its tab is at a shell prompt")).toBeTruthy());
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await view.unmount();
  });

  test('says the agent is compacting above the composer, and a message sent meanwhile is still on its way', async () => {
    mockParams = { host: 'compacting', terminal: '7' };
    mockConn = connection(tree({ terminals: [{ id: 7n, agent: 'codex', title: 'Codex', closed: false, modes, compacting: true }] }));
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByLabelText('Compacting conversation')).toBeTruthy());
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      await fireEvent.changeText(view.getByPlaceholderText('Message Codex'), 'Check the CI run too');
      await fireEvent.press(view.getByLabelText('Send'));
      await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, '\r'));
      // Past the wait after which a message nobody has seen reads as lost,
      // and read again since.
      clock.mockReturnValue(start + 20_000);
      const reads = mockConn.conversation.mock.calls.length;
      await waitFor(() => expect(mockConn.conversation.mock.calls.length).toBeGreaterThan(reads + 1), { timeout: 3000 });
      expect(view.getByLabelText('Check the CI run too. Sending.')).toBeTruthy();
      expect(view.queryByLabelText(/Not in the conversation/)).toBeNull();
      // Said once, above the composer, not as a working row in the chat.
      expect(view.queryByLabelText(/is working/)).toBeNull();
    } finally {
      clock.mockRestore();
    }
    await view.unmount();
  });

  test('holding a table or a code block copies its turn, from inside the scroller it drags in', async () => {
    const text = 'Two ways:\n\n| Way | Cost |\n|---|---|\n| Cache | low |\n\n```sh\ncargo check\n```';
    mockConn = connection(tree(), {
      conversation: jest.fn(async () => ({
        supported: true, reason: '', fresh: true, session: 'one', next: 4n, queued: [], turns: [{ kind: 2, text }],
      })),
    });
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('cargo check')).toBeTruthy());
    // The turn's own hold, one inside each sideways scroller, and one on the
    // table's first column, which stays put beside its scroller: a hold
    // only on the turn kept the scroll view from starting a drag.
    expect(view.getAllByHintText('Hold to copy')).toHaveLength(4);
    await fireEvent(view.getByText('Cache'), 'longPress');
    expect(mockCopied).toHaveBeenLastCalledWith(text);
    await fireEvent(view.getByText('cargo check'), 'longPress');
    expect(mockCopied).toHaveBeenCalledTimes(2);
    expect(mockCopied).toHaveBeenLastCalledWith(text);
    expect(view.getByText('Copied')).toBeTruthy();
    // Said a moment, then gone.
    await waitFor(() => expect(view.queryByText('Copied')).toBeNull(), { timeout: 2500 });
    await view.unmount();
  });

  test('shuts a run of tool calls under its count, and opens it on a tap', async () => {
    mockParams = { host: 'host', terminal: '8' };
    mockConn = connection(tree(), {
      conversation: jest.fn(async () => ({
        supported: true,
        reason: '',
        fresh: true,
        session: 'one',
        next: 5n,
        queued: [],
        turns: [
          { kind: 1, text: 'Fix the build' },
          { kind: 3, text: '$ cargo test', tool: 'Bash' },
          { kind: 3, text: 'Edited main.rs', tool: 'Edit' },
          { kind: 3, text: '$ cargo build', tool: 'Bash' },
          { kind: 2, text: 'Fixed it.' },
          { kind: 3, text: 'Read lib.rs', tool: 'Read' },
        ],
      })),
    });
    const view = await render(<Session />);
    const group = await waitFor(() => view.getByLabelText('3 tool calls: Bash, Edit'));
    expect(view.queryByText('$ cargo test')).toBeNull();
    // A lone tool call shuts under its count too.
    expect(view.getByLabelText('1 tool call: Read')).toBeTruthy();
    expect(view.queryByText('Read lib.rs')).toBeNull();
    await fireEvent.press(group);
    expect(view.getByText('$ cargo test')).toBeTruthy();
    expect(view.getByText('Edited main.rs')).toBeTruthy();
    expect(view.getByText('$ cargo build')).toBeTruthy();
    await fireEvent.press(group);
    expect(view.queryByText('$ cargo test')).toBeNull();
    await view.unmount();
  });

  const permission = (id: bigint) => ({
    id, terminalId: 7n, answerable: true, tool: 'Bash', subject: 'npm test', always: true,
    risk: { level: 'medium', confidence: 0.8 },
  });

  test('answering a permission tucks its card away on the tap, before the desktop replies', async () => {
    const question = permission(1n);
    // The desktop's reply is held: the card must not wait for it.
    let reply: (why: string | null) => void = () => {};
    mockConn = connection(tree({ activity: 4, question }), {
      answer: jest.fn(() => new Promise<string | null>((resolve) => { reply = resolve; })),
    });
    const view = await render(<Session />);
    expect(view.getByText('Wants to use Bash')).toBeTruthy();
    expect(view.getByText('$ npm test')).toBeTruthy();
    expect(view.getByText('Medium risk · 80%')).toBeTruthy();
    await fireEvent.press(view.getByText('Allow once'));
    expect(mockConn.answer).toHaveBeenCalledWith(question, 1);
    // Going, the button tapped wearing its mark: no button takes a second tap.
    await fireEvent.press(view.getByText('Deny'));
    expect(mockConn.answer).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(view.queryByText('Wants to use Bash')).toBeNull());
    expect(view.queryByText('Allow once')).toBeNull();
    await act(async () => reply(null));
    // Taken: the card stays gone until the desktop's snapshot drops the question.
    expect(view.queryByText('Wants to use Bash')).toBeNull();
    expect(mockConn.answer).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('a refused answer brings the card back with the reason', async () => {
    const question = permission(2n);
    mockConn = connection(tree({ activity: 4, question }), {
      answer: jest.fn(async () => 'that prompt has already been answered'),
    });
    const view = await render(<Session />);
    await fireEvent.press(view.getByText('Deny'));
    await waitFor(() => expect(mockConn.answer).toHaveBeenCalledWith(question, 3));
    await waitFor(() => expect(view.getByText('that prompt has already been answered')).toBeTruthy());
    expect(view.getByText('Wants to use Bash')).toBeTruthy();
    expect(view.getByText('Deny')).toBeTruthy();
    await view.unmount();
  });

  test('Always asks who you are first, and keeps the card when you are not', async () => {
    const question = permission(3n);
    mockConn = connection(tree({ activity: 4, question }));
    const view = await render(<Session />);
    mockConfirmIdentity.mockResolvedValueOnce(false);
    await fireEvent.press(view.getByText('Always'));
    expect(mockConfirmIdentity).toHaveBeenCalledWith('Always allow Bash');
    expect(mockConn.answer).not.toHaveBeenCalled();
    expect(view.getByText('Wants to use Bash')).toBeTruthy();
    await fireEvent.press(view.getByText('Always'));
    await waitFor(() => expect(mockConn.answer).toHaveBeenCalledWith(question, 2));
    await waitFor(() => expect(view.queryByText('Wants to use Bash')).toBeNull());
    await view.unmount();
  });

  test('a permission answered on the Mac tucks its card away, and the chips wait for it to go', async () => {
    mockConn = connection(tree({ activity: 4, question: permission(4n) }));
    const view = await render(<Session />);
    expect(view.getByText('Wants to use Bash')).toBeTruthy();
    expect(view.queryByText('Continue')).toBeNull();
    // The snapshot drops the question and the agent is back at its prompt:
    // the card slides away rather than vanishing, and the chips come back
    // only once it has gone.
    mockConn.snapshot = connection(tree({ activity: 0 })).snapshot;
    await view.rerender(<Session />);
    expect(view.getByText('Wants to use Bash')).toBeTruthy();
    expect(view.queryByText('Continue')).toBeNull();
    await waitFor(() => expect(view.queryByText('Wants to use Bash')).toBeNull());
    expect(view.getByText('Continue')).toBeTruthy();
    await view.unmount();
  });

  test('a permission asked while the last one tucks away shows once it has gone', async () => {
    mockConn = connection(tree({ activity: 4, question: permission(5n) }));
    const view = await render(<Session />);
    await fireEvent.press(view.getByText('Allow once'));
    mockConn.snapshot = connection(tree({ activity: 4, question: { ...permission(6n), subject: 'npm run build' } })).snapshot;
    await view.rerender(<Session />);
    expect(view.getByText('$ npm test')).toBeTruthy();
    expect(view.queryByText('$ npm run build')).toBeNull();
    await waitFor(() => expect(view.getByText('$ npm run build')).toBeTruthy());
    expect(view.queryByText('$ npm test')).toBeNull();
    await fireEvent.press(view.getByText('Deny'));
    expect(mockConn.answer).toHaveBeenLastCalledWith(expect.objectContaining({ id: 6n }), 3);
    await view.unmount();
  });

  test("answers Codex's question form with its options and no words of your own", async () => {
    const question = {
      id: 4n, terminalId: 7n, answerable: true, tool: 'request_user_input', subject: 'Which crate?', always: false,
      plan: false,
      asks: [
        { question: 'Which crate?', header: 'Scope', multiSelect: false, choices: [
          { label: 'ket-core', description: 'The engine' },
          { label: 'ket-ui', description: 'The window' },
        ] },
      ],
    };
    mockConn = connection(tree({ activity: 4, question }), { respond: jest.fn(async () => null) });
    const view = await render(<Session />);
    expect(view.getByText('Which crate?')).toBeTruthy();
    expect(view.queryByPlaceholderText('Or write your own')).toBeNull();
    expect(view.queryByText('Allow once')).toBeNull();
    await fireEvent.press(view.getByText('ket-ui'));
    await fireEvent.press(view.getByText('Send answer'));
    await waitFor(() =>
      expect(mockConn.respond).toHaveBeenCalledWith(question, { picks: [{ choices: [1], other: '' }] }),
    );
    await view.unmount();
  });

  test("answers Codex's Implement this plan? from the chat", async () => {
    const question = {
      id: 5n, terminalId: 7n, answerable: true, tool: 'Dialog', subject: '', always: false, plan: false,
      asks: [
        { question: 'Implement this plan?', header: '', multiSelect: false, choices: [
          { label: 'Yes, implement this plan', description: '' },
          { label: 'Yes, clear context and implement', description: '' },
          { label: 'No, stay in Plan mode', description: '' },
        ] },
      ],
    };
    mockConn = connection(tree({ activity: 4, questions: [question] }), { respond: jest.fn(async () => null) });
    const view = await render(<Session />);
    expect(view.getByText('Implement this plan?')).toBeTruthy();
    await fireEvent.press(view.getByText('Yes, implement this plan'));
    await fireEvent.press(view.getByText('Send answer'));
    await waitFor(() =>
      expect(mockConn.respond).toHaveBeenCalledWith(question, { picks: [{ choices: [0], other: '' }] }),
    );
    await view.unmount();
  });

  test('shows old/unsupported hosts and sends a composed message', async () => {
    mockConn = connection(tree(), { hostMinor: 6 });
    const old = await render(<Session />);
    expect(old.getByText(/older than this app/)).toBeTruthy();
    await fireEvent.press(old.getByText('Open the terminal'));
    expect(mockRouter.push).toHaveBeenCalledWith('/terminal/host/7');
    await old.unmount();

    // The screen keeps each conversation it has read for the app's lifetime,
    // and shows those turns over the reason; another desktop has none kept.
    mockParams = { host: 'other', terminal: '7' };
    mockConn = connection(tree(), {
      conversation: jest.fn(async () => ({ supported: false, reason: 'not available', fresh: false, session: '', next: 0n, queued: [], turns: [] })),
    });
    const unsupported = await render(<Session />);
    await waitFor(() => expect(unsupported.getByText('Not available.')).toBeTruthy());
    await unsupported.unmount();

    mockParams = { host: 'host', terminal: '7' };
    mockConn = connection();
    const view = await render(<Session />);
    const input = view.getByPlaceholderText('Message Codex');
    await fireEvent.changeText(input, ' hello ');
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, 'hello'));
    await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, '\r'));
    expect(view.getByText('hello')).toBeTruthy();
    await view.unmount();
    expect(mockConn.releaseControl).toHaveBeenCalledWith(7n);
  });

  test('a task started from this phone is the whole chat until it arrives, whatever the desktop says meanwhile', async () => {
    // Drawn in place by the starting screen, under that screen's params.
    mockParams = { host: 'started', at: '1000' } as never;
    const waiting = { supported: false, reason: 'no agent has reported from this terminal yet', fresh: false, session: '', next: 0n, queued: [], turns: [] };
    let reply: object = waiting;
    mockConn = connection(tree({ activity: 1 }), { conversation: jest.fn(async () => reply) });
    const started = { host: 'started', terminal: '7', seed: { text: 'Fix the login', draft: 'and the tests' } };
    const view = await render(<Chat started={started} />);
    expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
    expect(view.getByPlaceholderText('Message Codex').props.value).toBe('and the tests');
    expect(view.queryByText('Loading the conversation…')).toBeNull();
    await waitFor(() => expect(mockConn.conversation).toHaveBeenCalledWith(7n, 0n, ''));
    await act(async () => {});
    expect(view.queryByText('No agent has reported from this terminal yet.')).toBeNull();
    expect(view.queryByText('Open the terminal')).toBeNull();
    expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();

    // The agent has it: the conversation takes over from the message.
    reply = { supported: true, reason: '', fresh: true, session: 'one', next: 2n, queued: [], turns: [{ kind: 1, text: 'Fix the login' }, { kind: 2, text: 'On it.' }] };
    await waitFor(() => expect(view.getByText('On it.')).toBeTruthy(), { timeout: 3000 });
    expect(view.queryByLabelText('Fix the login. Sending.')).toBeNull();
    await view.unmount();

    // A reason that isn't the agent opening is shown, task or no task.
    mockConn = connection(tree({ activity: 1 }), {
      conversation: jest.fn(async () => ({ ...waiting, reason: 'that terminal has closed' })),
    });
    const closed = await render(<Chat started={{ ...started, host: 'closed' }} />);
    await waitFor(() => expect(closed.getByText('That terminal has closed.')).toBeTruthy());
    expect(closed.getByLabelText('Fix the login. Sending.')).toBeTruthy();
    await closed.unmount();

    // A chat opened on its own still says why it has nothing to show.
    mockParams = { host: 'fresh', terminal: '7' };
    mockConn = connection(tree(), { conversation: jest.fn(async () => waiting) });
    const plain = await render(<Session />);
    await waitFor(() => expect(plain.getByText('No agent has reported from this terminal yet.')).toBeTruthy());
    await plain.unmount();
  });

  // A task started from this phone, drawn in place by the starting screen:
  // the agent it was started on makes no difference to what the chat shows.
  describe('started from this phone', () => {
    const opening = ['no agent has reported from this terminal yet', "the session's transcript isn't there yet"];
    const reply = (reason: string) => ({ supported: false, reason, fresh: false, session: '', next: 0n, queued: [], turns: [] });
    const agentTree = (agent: string, terminal: object = {}) =>
      tree({ agent, activity: 1, terminals: [{ id: 7n, agent, title: agent, closed: false, ...terminal }] });
    const started = (host: string) => ({ host, terminal: '7', seed: { text: 'Fix the login', draft: '' } });
    let hosts = 0;
    // A host of its own each time: chats are kept by host and terminal.
    const fresh = () => `started-${(hosts += 1)}`;

    test('starts the hand-off timer afresh after slow worktree creation', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now() - 180_000, terminal: 7n, before: [] }],
        conversation: jest.fn(async () => reply(opening[0])),
      });
      const view = await render(<Chat started={started(mockParams.host)} />);
      await waitFor(() => expect(mockConn.conversation).toHaveBeenCalled());
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      await view.unmount();
    });

    test('holds a slow agent startup instead of declaring the prompt undelivered', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now() - 180_000, openedAt: Date.now() - 30_000, terminal: 7n, before: [] }],
        conversation: jest.fn(async () => reply(opening[0])),
      });
      const view = await render(<Session />);
      await waitFor(() => expect(view.getByLabelText('Fix the login. Waiting on your Mac.')).toBeTruthy());
      await view.unmount();
    });

    test('does not restore a dismissed task when the chat is reopened', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now() - 180_000, terminal: 7n, before: [] }],
        conversation: jest.fn(async () => reply(opening[0])),
      });
      const view = await render(<Session />);
      await waitFor(() => expect(view.getByLabelText('Fix the login. Not in the conversation, check the terminal.')).toBeTruthy());
      await fireEvent.press(view.getByLabelText('Fix the login. Not in the conversation, check the terminal.'));
      expect(mockConn.asked[0].delivery).toBe('dismissed');
      await view.unmount();
      const reopened = await render(<Session />);
      await waitFor(() => expect(reopened.getByText('No agent has reported from this terminal yet.')).toBeTruthy());
      expect(reopened.queryByText('Fix the login')).toBeNull();
      await reopened.unmount();
    });

    test('allows startup time even when an empty transcript is already readable', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now() - 30_000, openedAt: Date.now() - 30_000, terminal: 7n, before: [] }],
        conversation: jest.fn(async () => ({ supported: true, reason: '', fresh: true, session: 'readying', next: 10n, queued: [], turns: [] })),
      });
      const view = await render(<Session />);
      await waitFor(() => expect(view.getByLabelText('Fix the login. Waiting on your Mac.')).toBeTruthy());
      await view.unmount();
    });

    test('does not infer non-delivery from a recent transcript window', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now() - 180_000, terminal: 7n, before: [] }],
        conversation: jest.fn(async () => ({ supported: true, reason: '', fresh: true, session: 'long-running', next: 5_000_000n, queued: [], turns: [{ kind: 3, text: 'Later work', tool: 'Read' }] })),
      });
      const view = await render(<Session />);
      await waitFor(() => expect(mockConn.asked[0].delivery).toBe('superseded'));
      expect(view.queryByText('Fix the login')).toBeNull();
      await view.unmount();
      const reopened = await render(<Session />);
      expect(reopened.queryByText('Fix the login')).toBeNull();
      await reopened.unmount();
    });

    test('retires the task if the same terminal moves to another conversation', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      let current = { supported: true, reason: '', fresh: true, session: 'first', next: 0n, queued: [], turns: [] as object[] };
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt: 'Fix the login', agent: 'codex', at: Date.now(), terminal: 7n, before: [] }],
        conversation: jest.fn(async () => current),
      });
      const view = await render(<Session />);
      await waitFor(() => expect(mockConn.asked[0].session).toBe('first'));
      current = { ...current, session: 'second', turns: [{ kind: 1, text: 'A different task' }] };
      await waitFor(() => expect(view.getByText('A different task')).toBeTruthy(), { timeout: 3000 });
      expect(view.queryByText('Fix the login')).toBeNull();
      expect(mockConn.asked[0].delivery).toBe('superseded');
      await view.unmount();
      const reopened = await render(<Session />);
      expect(reopened.queryByText('Fix the login')).toBeNull();
      await reopened.unmount();
    });

    test('recovers an unreported task when its chat is reopened, without sending it again', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      const prompt = 'Look into the status of\na long task that must stay copyable.';
      mockConn = connection(agentTree('codex', {}), {
        asked: [{ project: 'project', prompt, agent: 'codex', at: Date.now() - 180_000, before: [], terminal: 7n }],
        conversation: jest.fn(async () => reply(opening[0])),
      });
      mockConn.snapshot.projects[0].worktrees[0].branch = 'look-into-the-status-of-k3f9';
      const view = await render(<Session />);
      await waitFor(() => expect(view.getByLabelText(`${prompt}. Not in the conversation, check the terminal.`)).toBeTruthy());
      expect(mockConn.type).not.toHaveBeenCalled();
      expect(mockConn.sendFiles).not.toHaveBeenCalled();
      expect(view.queryByText('No agent has reported from this terminal yet.')).toBeNull();
      await view.unmount();
    });

    test('does not mark an older initial task as undelivered when a long transcript arrives', async () => {
      mockParams = { host: fresh(), terminal: '7' };
      const prompt = 'Look into the status of the project';
      mockConn = connection(agentTree('codex'), {
        asked: [{ project: 'project', prompt, agent: 'codex', at: Date.now() - 180_000, before: [], terminal: 7n }],
        conversation: jest.fn(async () => ({
          supported: true, reason: '', fresh: true, session: 'started', next: 20n, queued: [],
          turns: [{ kind: 1, text: prompt }, ...Array.from({ length: 8 }, (_, i) => ({ kind: 2, text: `Reply ${i}` }))],
        })),
      });
      mockConn.snapshot.projects[0].worktrees[0].branch = 'look-into-the-status-of-k3f9';
      const view = await render(<Session />);
      await waitFor(() => expect(view.getByText('Reply 7')).toBeTruthy());
      expect(view.queryByLabelText(`${prompt}. Not in the conversation, check the terminal.`)).toBeNull();
      expect(view.getAllByText(prompt)).toHaveLength(1);
      await view.unmount();
    });

    test.each(
      ['claude', 'codex', 'grok', 'opencode'].flatMap((agent) => opening.map((reason) => [agent, reason] as const)),
    )('shows only the task on its way for %s while the desktop says "%s"', async (agent, reason) => {
      mockParams = { host: 'x', at: '1000' } as never;
      mockConn = connection(agentTree(agent), { conversation: jest.fn(async () => reply(reason)) });
      const view = await render(<Chat started={started(fresh())} />);
      await waitFor(() => expect(mockConn.conversation).toHaveBeenCalled());
      await act(async () => {});
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      expect(view.queryByText(/has reported|isn.t there yet|Loading the conversation/)).toBeNull();
      expect(view.queryByText('Open the terminal')).toBeNull();
      await view.unmount();
    });

    test('says nothing while the first read is on its way, where a chat opened on its own says it is loading', async () => {
      mockParams = { host: 'x', at: '1000' } as never;
      mockConn = connection(agentTree('codex'), { conversation: jest.fn(() => new Promise(() => {})) });
      const view = await render(<Chat started={started(fresh())} />);
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      expect(view.queryByText('Loading the conversation…')).toBeNull();
      await view.unmount();

      mockParams = { host: fresh(), terminal: '7' };
      const plain = await render(<Session />);
      expect(plain.getByText('Loading the conversation…')).toBeTruthy();
      await plain.unmount();
    });

    test('still says when the Mac can never read this agent’s conversation', async () => {
      mockParams = { host: 'x', at: '1000' } as never;
      mockConn = connection(agentTree('aider'), {
        conversation: jest.fn(async () => reply("aider's sessions can't be read as a conversation yet")),
      });
      const view = await render(<Chat started={started(fresh())} />);
      await waitFor(() => expect(view.getByText("Aider's sessions can't be read as a conversation yet.")).toBeTruthy());
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      await view.unmount();
    });

    test('still says when the desktop keeps failing to send the conversation', async () => {
      mockParams = { host: 'x', at: '1000' } as never;
      mockConn = connection(agentTree('claude'), {
        conversation: jest.fn(async () => {
          throw new Error('socket closed');
        }),
      });
      const view = await render(<Chat started={started(fresh())} />);
      await waitFor(() => expect(view.getByText(/isn’t sending the conversation: socket closed/)).toBeTruthy(), {
        timeout: 4000,
      });
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      await view.unmount();
    });

    test('stays the chat when the Claude terminal shows agent view', async () => {
      mockParams = { host: 'x', at: '1000' } as never;
      mockConn = connection(agentTree('claude', { agentView: { listed: true, sessions: [] } }), {
        conversation: jest.fn(async () => reply(opening[0])),
      });
      const view = await render(<Chat started={started(fresh())} />);
      await waitFor(() => expect(mockConn.conversation).toHaveBeenCalled());
      expect(view.queryByText('Agent view')).toBeNull();
      expect(view.getByLabelText('Fix the login. Sending.')).toBeTruthy();
      expect(view.getByPlaceholderText('Message Claude')).toBeTruthy();
      await view.unmount();

      // The same terminal opened on its own is the list.
      mockParams = { host: fresh(), terminal: '7' };
      const list = await render(<Session />);
      expect(list.getByText('Agent view')).toBeTruthy();
      await list.unmount();
    });
  });

  test('attaches a photo from the + menu and sends it with the words', async () => {
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Attach a photo or file'));
    await fireEvent.press(view.getByText('Photos'));
    await waitFor(() => expect(view.getByLabelText('Remove IMG_1.jpg')).toBeTruthy());
    expect(mockFromPhotos).toHaveBeenCalledWith(10);
    // The chips send at once, so not while a photo waits for the message:
    // they fold away.
    await waitFor(() => expect(view.queryByText('Continue')).toBeNull());

    await fireEvent.changeText(view.getByPlaceholderText('Message Codex'), 'the tab bar');
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.sendFiles).toHaveBeenCalledWith(7n, 'the tab bar', [mockPhoto]));
    // The desktop types the words and Enter itself.
    expect(mockConn.type).not.toHaveBeenCalled();
    expect(view.getByLabelText('IMG_1.jpg, sending')).toBeTruthy();
    expect(view.queryByLabelText('Remove IMG_1.jpg')).toBeNull();
    await view.unmount();
  });

  test('keeps a photo on its message while the agent’s queue holds it', async () => {
    mockParams = { host: 'queued-photo', terminal: '7' };
    let queued: string[] = [];
    mockConn = connection(tree({ activity: 2 }), {
      conversation: jest.fn(async () => ({ supported: true, reason: '', fresh: true, session: 'one', next: 4n, queued, turns: [] })),
    });
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Attach a photo or file'));
    await fireEvent.press(view.getByText('Photos'));
    await waitFor(() => expect(view.getByLabelText('Remove IMG_1.jpg')).toBeTruthy());
    await fireEvent.changeText(view.getByPlaceholderText('Message Codex'), 'the tab bar');
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.sendFiles).toHaveBeenCalled());

    queued = ['the tab bar'];
    await waitFor(() => expect(view.getByLabelText('the tab bar. Queued, read when the agent finishes this step.')).toBeTruthy(), { timeout: 3000 });
    expect(view.getByLabelText('IMG_1.jpg')).toBeTruthy();
    expect(view.getAllByText('the tab bar')).toHaveLength(1);
    await view.unmount();
  });

  test('shows the files a message queued at the desktop carries as chips', async () => {
    mockParams = { host: 'queued-files', terminal: '7' };
    mockConn = connection(tree({ activity: 2 }), {
      conversation: jest.fn(async () => ({
        supported: true, reason: '', fresh: true, session: 'one', next: 4n, turns: [],
        queued: ['Look at this\n\nAttached files:\n- /up/1/console.txt', 'Attached files:\n- /up/2/trace.json'],
      })),
    });
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('console.txt')).toBeTruthy());
    expect(view.getByLabelText('Look at this. Queued, read when the agent finishes this step.')).toBeTruthy();
    expect(view.getByLabelText('trace.json. Queued, read when the agent finishes this step.')).toBeTruthy();
    expect(view.queryByText(/Attached files/)).toBeNull();
    await view.unmount();
  });

  test('puts photos back in the field when they could not be sent', async () => {
    mockConn = connection(tree(), { sendFiles: jest.fn(async () => { throw new Error('the connection to the desktop dropped'); }) });
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Attach a photo or file'));
    await fireEvent.press(view.getByText('Photos'));
    await waitFor(() => expect(view.getByLabelText('Remove IMG_1.jpg')).toBeTruthy());
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(view.getByText(/Not sent: the connection to the desktop dropped. Everything is back in the field/)).toBeTruthy());
    expect(view.getByLabelText('Remove IMG_1.jpg')).toBeTruthy();
    await view.unmount();
  });

  test('says a desktop too old for files is, under +', async () => {
    mockConn = connection(tree(), { hostMinor: 11 });
    const view = await render(<Session />);
    await fireEvent.press(view.getByLabelText('Attach a photo or file'));
    expect(view.getByText(/is older than this app\. Update it, rebuild ket and start a\s+new host, to send photos and files/)).toBeTruthy();
    expect(view.queryByText('Photos')).toBeNull();
    await view.unmount();
  });

  test('sends with one press after the desktop took control back', async () => {
    let first = true;
    mockConn = connection(tree(), {
      type: jest.fn(async () => {
        if (!first) return true;
        first = false;
        return false;
      }),
    });
    const view = await render(<Session />);
    await fireEvent.changeText(view.getByPlaceholderText('Message Codex'), 'again');
    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, '\r'));
    expect(mockConn.takeControl).toHaveBeenCalledTimes(2);
    expect(mockConn.type.mock.calls.filter(([, text]: any) => text === 'again')).toHaveLength(2);
    expect(view.queryByText(/Send again/)).toBeNull();
    await view.unmount();
  });

  test('reads back a message with images and files as chips', async () => {
    mockParams = { host: 'readback', terminal: '7' };
    mockConn = connection(tree(), {
      conversation: jest.fn(async () => ({
        supported: true, reason: '', fresh: true, session: 'one', next: 4n, queued: [],
        turns: [{ kind: 1, images: 2, text: 'Both are from Safari\n\nAttached files:\n- /up/1/console.txt' }],
      })),
    });
    const view = await render(<Session />);
    await waitFor(() => expect(view.getByText('2 images')).toBeTruthy());
    expect(view.getByText('Both are from Safari')).toBeTruthy();
    expect(view.getByText('console.txt')).toBeTruthy();
    expect(view.queryByText(/Attached files/)).toBeNull();
    await view.unmount();
  });

  test('writes what the mic hears into the draft, and Send sends it', async () => {
    const view = await render(<Session />);
    const input = view.getByPlaceholderText('Message Codex');
    await fireEvent.press(view.getByLabelText('Dictate'));
    await waitFor(() => expect(view.getByText('Listening')).toBeTruthy());
    expect(mockListen).toHaveBeenCalledWith(false, expect.anything());
    expect(view.getByText(/transcribed on this iPhone/)).toBeTruthy();
    await act(async () => mockEars?.onHeard('run the tests'));
    expect(input.props.value).toBe('run the tests');

    await fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, 'run the tests'));
    expect(view.queryByText('Listening')).toBeNull();
    await view.unmount();
  });

  describe('a session gone cold', () => {
    const spell = { session: 'cold-one', sinceMs: 1000n, tokens: 312000n, costMicros: 6240000n, summary: 're-caches 312k tokens, about $6.24 at API prices' };
    const coldTree = (sinceMs = spell.sinceMs) =>
      tree({ agent: 'claude', terminals: [{ id: 7n, agent: 'claude', title: 'Claude', closed: false, cold: { ...spell, sinceMs } }] });

    test('asks once as the chat opens, and Continue leaves the session as it is', async () => {
      mockConn = connection(coldTree(2000n), { hostMinor: 28, startFresh: jest.fn(async () => true) });
      const view = await render(<Chat />);
      expect(view.getByText('This session went cold')).toBeTruthy();
      expect(view.getByText('Continuing re-caches 312k tokens, about $6.24 at API prices.')).toBeTruthy();
      await fireEvent.press(view.getByText('Continue'));
      await waitFor(() => expect(view.queryByText('This session went cold')).toBeNull());
      expect(mockConn.startFresh).not.toHaveBeenCalled();
      await view.unmount();
      // Answered for this spell: opening the chat again does not ask again.
      const again = await render(<Chat />);
      expect(again.queryByText('This session went cold')).toBeNull();
      await again.unmount();
    });

    test('Start fresh asks the desktop, then follows the terminal it names', async () => {
      const startFresh = jest.fn(
        async (_terminal: bigint, _session: string, _since: bigint): Promise<{ terminalId: bigint } | { why: string } | false> => ({
          terminalId: 9n,
        }),
      );
      const awaitTerminal = jest.fn(async (_id: bigint) => {});
      mockConn = connection(coldTree(3000n), { hostMinor: 28, startFresh, awaitTerminal });
      const view = await render(<Chat />);
      await fireEvent.press(view.getByText('Start fresh'));
      await waitFor(() => expect(startFresh).toHaveBeenCalledWith(7n, 'cold-one', 3000n));
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/session/host/9'));
      expect(awaitTerminal).toHaveBeenCalledWith(9n);
      await view.unmount();
    });

    test('Start fresh carries what was being written to the fresh chat', async () => {
      const startFresh = jest.fn(async (): Promise<{ terminalId: bigint } | { why: string } | false> => ({ terminalId: 9n }));
      mockConn = connection(
        tree({
          agent: 'claude',
          terminals: [
            { id: 7n, agent: 'claude', title: 'Claude', closed: false, cold: { ...spell, sinceMs: 3700n } },
            { id: 9n, agent: 'claude', title: 'Claude', closed: false },
          ],
        }),
        { hostMinor: 28, startFresh, awaitTerminal: jest.fn(async () => {}) },
      );
      const view = await render(<Chat />);
      await fireEvent.changeText(view.getByPlaceholderText('Message Claude'), 'half a thought');
      await fireEvent.press(view.getByText('Start fresh'));
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/session/host/9'));
      await view.unmount();
      mockParams = { host: 'host', terminal: '9' };
      const fresh = await render(<Chat />);
      expect(fresh.getByPlaceholderText('Message Claude').props.value).toBe('half a thought');
      await fresh.unmount();
    });

    test('a chat left while its fresh session starts does not move whatever is on screen', async () => {
      let resolve: (outcome: { terminalId: bigint }) => void = () => {};
      const startFresh = jest.fn(
        () => new Promise<{ terminalId: bigint } | { why: string } | false>((done) => (resolve = done)),
      );
      mockConn = connection(coldTree(3800n), { hostMinor: 28, startFresh, awaitTerminal: jest.fn(async () => {}) });
      const view = await render(<Chat />);
      await fireEvent.press(view.getByText('Start fresh'));
      await waitFor(() => expect(startFresh).toHaveBeenCalled());
      expect(view.getByText('Starting a fresh session on your Mac…')).toBeTruthy();
      await view.unmount();
      await act(async () => resolve({ terminalId: 9n }));
      expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    test('a message sent while the fresh session starts goes as typed, and the chat stays', async () => {
      let resolve: (outcome: { terminalId: bigint }) => void = () => {};
      const startFresh = jest.fn(
        () => new Promise<{ terminalId: bigint } | { why: string } | false>((done) => (resolve = done)),
      );
      mockConn = connection(coldTree(3900n), { hostMinor: 28, startFresh, awaitTerminal: jest.fn(async () => {}) });
      const view = await render(<Chat />);
      await fireEvent.press(view.getByText('Start fresh'));
      await waitFor(() => expect(startFresh).toHaveBeenCalled());
      await fireEvent.changeText(view.getByPlaceholderText('Message Claude'), 'one more thing');
      await fireEvent.press(view.getByLabelText('Send'));
      await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, 'one more thing'));
      await act(async () => resolve({ terminalId: 9n }));
      await waitFor(() =>
        expect(view.getByText('Your message went to this session, so the chat stays on it. The fresh one is open beside it on your Mac.')).toBeTruthy(),
      );
      expect(mockRouter.replace).not.toHaveBeenCalled();
      await view.unmount();
    });

    test('a Start fresh the desktop refuses says why and stays in this session', async () => {
      const startFresh = jest.fn(async (): Promise<{ terminalId: bigint } | { why: string } | false> => ({
        why: "it's working — start fresh once this turn is done",
      }));
      mockConn = connection(coldTree(3500n), { hostMinor: 28, startFresh, awaitTerminal: jest.fn(async () => {}) });
      const view = await render(<Chat />);
      await fireEvent.press(view.getByText('Start fresh'));
      await waitFor(() =>
        expect(view.getByText("Not started fresh: it's working — start fresh once this turn is done")).toBeTruthy(),
      );
      expect(mockRouter.replace).not.toHaveBeenCalled();
      // Still cold, and still asked about.
      expect(view.getByText('This session went cold')).toBeTruthy();
      await view.unmount();
    });

    test('sending a message is the answer Continue, and goes as typed', async () => {
      mockConn = connection(coldTree(4000n), { hostMinor: 28, startFresh: jest.fn(async () => true) });
      const view = await render(<Chat />);
      expect(view.getByText('This session went cold')).toBeTruthy();
      await fireEvent.changeText(view.getByPlaceholderText('Message Claude'), 'carry on');
      await fireEvent.press(view.getByLabelText('Send'));
      await waitFor(() => expect(mockConn.type).toHaveBeenCalledWith(7n, 'carry on'));
      await waitFor(() => expect(view.queryByText('This session went cold')).toBeNull());
      expect(mockConn.startFresh).not.toHaveBeenCalled();
      await view.unmount();
    });

    test('a desktop older than 1.28 is never asked', async () => {
      mockConn = connection(coldTree(5000n), { hostMinor: 27 });
      const view = await render(<Chat />);
      expect(view.queryByText('This session went cold')).toBeNull();
      await view.unmount();
    });
  });
});
