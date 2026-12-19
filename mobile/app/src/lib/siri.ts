// ket by voice: Siri's commands — what's waiting, allow it, deny it, read
// the last reply, send a message, start a task, add to the backlog —
// answered from the paired Macs as the app sees them. Each command is an App Intent in modules/ket-siri, run in this
// app's own process, which asks here through the KetSiri module and says
// what this answers.
//
// Siri can start ket in the background, where no screen is drawn and the
// routes never load, so this is started from the app's entry, index.ts, and
// reaches the Macs itself. With the app lock up — the iPhone locked, or
// ket not unlocked since it last locked — only "What's waiting" answers, and
// it can't allow: Siri is anyone's who holds the phone.

import { Activity, Answer_Choice, type Question, Turn_Kind, type WorktreeSummary } from '@ket/remote';
import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { agentOf, agentTerminal, everyWorktree, isUnread, promptKind, questionsOf } from './activity';
import { type HostConnection, connection } from './connection';
import { viewOf } from './live-activity';
import { type Block, type Run, markdown } from './markdown';
import { settling } from './settling';
import { lockUp } from './lock';
import { getHiddenProjects, getLock, listHosts } from './store';
import { reasonOf, sentence } from './text';
import { agentLabel } from './theme';

/** What a command sends: whether the iPhone is locked, always, and what
 * the command was given. */
type Payload = { locked?: boolean; worktree?: string; project?: string; text?: string; prompt?: string; allow?: boolean };

/** A worktree as Siri names it, its id "<host id>/<worktree id>". For Allow
 * and Deny, the prompt waiting in it and how Siri asks before allowing it. */
type Spoken = { id: string; name: string; project: string; prompt?: string; confirm?: string };

/** A project as Siri names it, its id "<host id>/<project id>", with its
 * Mac's name when more than one answered. */
type Project = { id: string; name: string; mac?: string };

/** What Siri is told: what it says, and for a command that goes on, what
 * it asks next — yes or no to `confirm`, which answers `prompt`; which
 * worktree, when `pick`; or which of `worktrees` or `projects`. */
type Reply = { say: string; confirm?: string; prompt?: string; pick?: boolean; worktrees?: Spoken[]; projects?: Project[] };

type Events = { onAsk(event: { id: string; kind: string; payload: Payload }): void };

declare class KetSiri extends NativeModule<Events> {
  ready(): void;
  reply(id: string, reply: string): void;
}

/** Missing off iOS, from Expo Go and from a build made before it was. */
const native: KetSiri | null = Platform.OS === 'ios' ? requireOptionalNativeModule<KetSiri>('KetSiri') : null;

/** How long Siri waits for the paired Macs and, once one has answered, how
 * much longer for the rest. */
const REACH_MS = 8_000;
const REST_MS = 1_000;

/** About the most of a reply Siri reads: it stops at the sentence end
 * before. */
const MOST_SPOKEN = 600;

/** The longest command Siri reads out to allow: past it, the app. */
const MOST_COMMAND = 300;

/** The text, then Enter on its own a moment later, as the chat sends it. */
const ENTER_AFTER_MS = 250;

const UNREACHED = 'ket couldn’t reach your Mac.';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The paired Macs that answer, with their worktree lists. A session kept
 * from before is probed first: Siri asks while ket stays in the background,
 * where coming back to the front never does. */
async function reach(): Promise<HostConnection[]> {
  const conns = (await listHosts()).map((host) => connection(host));
  for (const conn of conns) if (conn.state.status === 'offline') conn.retry();
  await Promise.all(conns.map((conn) => conn.check()));
  const start = Date.now();
  let firstAt: number | null = null;
  for (;;) {
    const now = Date.now();
    const up = conns.filter(({ state }) => state.status === 'connected' && state.snapshot !== null && !settling(state, now));
    if (up.length > 0) firstAt ??= now;
    if (up.length === conns.length || now - start >= REACH_MS || (firstAt !== null && now - firstAt >= REST_MS)) {
      if (up.length === 0) throw new Error(UNREACHED);
      return up;
    }
    await wait(200);
  }
}

type Waiting = { conn: HostConnection; worktree: WorktreeSummary; question?: Question };

/** Every prompt waiting on you, Mac by Mac in list order. A worktree
 * waiting on a prompt its Mac couldn't read counts once, without one. */
function waitingOn(conns: HostConnection[]): Waiting[] {
  return conns.flatMap((conn) =>
    everyWorktree(conn.state.snapshot)
      .filter(({ worktree }) => worktree.activity === Activity.BLOCKED)
      .flatMap(({ worktree }) => {
        const questions = questionsOf(worktree).filter((question) => question !== undefined);
        return questions.length > 0 ? questions.map((question) => ({ conn, worktree, question })) : [{ conn, worktree }];
      }),
  );
}

/** A permission prompt Siri can answer. A question or a plan takes the app. */
function answerable(question: Question | undefined): question is Question {
  return question !== undefined && question.answerable && question.terminalId !== 0n && promptKind(question.tool) === undefined;
}

/** Whether Siri can read out all of what a yes allows. The Mac cuts a long
 * subject with "…", and a command with none says nothing of what it runs. */
function spellable(question: Question): boolean {
  const subject = question.subject.trim();
  if (subject.endsWith('…') || subject.length > MOST_COMMAND) return false;
  return question.tool !== 'Bash' || subject !== '';
}

/** What a permission prompt asks to do: "run npm test", "use Edit on src/app.ts". */
function doing(question: Question): string {
  if (question.tool === 'Bash' && question.subject) return `run ${question.subject}`;
  return question.subject ? `use ${question.tool} on ${question.subject}` : `use ${question.tool}`;
}

function agentName(worktree: WorktreeSummary): string {
  return agentLabel(agentOf(worktree)) || 'The agent';
}

/** The prompt a yes answers, as Siri hands it back. */
function keyOf(conn: HostConnection, question: Question): string {
  return `${conn.id}/${question.terminalId}/${question.id}`;
}

/** One waiting prompt, read in full. */
function said({ worktree, question }: Waiting): string {
  const who = `${worktree.name}: ${agentName(worktree)}`;
  if (!question) return `${who} is waiting on you.`;
  const kind = promptKind(question.tool);
  if (kind === 'plan') return `${who} has a plan for you. Open the app to read it.`;
  if (kind === 'ask') return `${who} asks: ${sentence(question.asks[0]?.question || question.subject)} Answer it in the app.`;
  if (!spellable(question)) return `${who} wants to use ${question.tool}. Answer it in the app.`;
  return `${who} wants to ${doing(question)}.`;
}

/** The first prompt in full and how many more, and to allow the first
 * when it can be. With none, how many agents are running. */
function waiting(conns: HostConnection[], locked: boolean): Reply {
  const all = waitingOn(conns);
  if (all.length === 0) {
    const running = conns.reduce((sum, conn) => sum + viewOf(conn.state.snapshot).running, 0);
    const agents = running === 0 ? 'No agents are running.' : running === 1 ? '1 agent is running.' : `${running} agents are running.`;
    return { say: `Nothing is waiting on you. ${agents}` };
  }
  const [first] = all;
  const say = all.length > 1 ? `${said(first)} And ${all.length - 1} more.` : said(first);
  if (locked || !answerable(first.question) || !spellable(first.question)) return { say };
  return { say, confirm: `${say} Allow it?`, prompt: keyOf(first.conn, first.question) };
}

/** The worktrees with a permission prompt Siri can answer, each with its
 * first, or only worktree `id`. */
function prompts(conns: HostConnection[], id = ''): Reply {
  const worktrees = conns.flatMap((conn) =>
    everyWorktree(conn.state.snapshot).flatMap(({ project, worktree }) => {
      const question = questionsOf(worktree).find(answerable);
      const at = `${conn.id}/${worktree.id}`;
      if (!question || (id && id !== at)) return [];
      // Without `confirm`, Allow sends it to the app; Deny still can.
      const confirm = spellable(question) ? { confirm: `Allow ${agentName(worktree)} to ${doing(question)} in ${worktree.name}?` } : {};
      return [{ id: at, name: worktree.name, project: project.name, prompt: keyOf(conn, question), ...confirm }];
    }),
  );
  return worktrees.length > 0 ? { say: '', worktrees } : { say: 'Nothing is waiting for an answer.' };
}

/** Allows or denies the prompt `prompt` names, once. */
async function settle(conns: HostConnection[], { prompt = '', allow = false }: Payload): Promise<Reply> {
  const [host, terminal, id] = prompt.split('/');
  const conn = conns.find((c) => c.id === host);
  if (!conn) return { say: UNREACHED };
  const choice = allow ? Answer_Choice.ALLOW_ONCE : Answer_Choice.DENY;
  const refused = await conn.answer({ id: BigInt(id), terminalId: BigInt(terminal) }, choice);
  return { say: refused ? sentence(refused) : allow ? 'Allowed.' : 'Denied.' };
}

/** The worktrees with an agent in them, for Siri to offer. */
function worktrees(conns: HostConnection[]): Spoken[] {
  return conns.flatMap((conn) =>
    everyWorktree(conn.state.snapshot)
      .filter(({ worktree }) => agentTerminal(worktree))
      .map(({ project, worktree }) => ({ id: `${conn.id}/${worktree.id}`, name: worktree.name, project: project.name })),
  );
}

/** The worktree `id` names, on a Mac reached. */
function find(conns: HostConnection[], id = ''): { conn: HostConnection; worktree: WorktreeSummary } | undefined {
  const at = id.indexOf('/');
  const conn = conns.find((c) => c.id === id.slice(0, at));
  const worktree = everyWorktree(conn?.state.snapshot ?? null).find((w) => w.worktree.id === id.slice(at + 1))?.worktree;
  return conn && worktree ? { conn, worktree } : undefined;
}

/** What the agent in `worktree` said last, and when. */
async function lastSaid(conn: HostConnection, worktree: WorktreeSummary) {
  const terminal = agentTerminal(worktree);
  if (!terminal) return undefined;
  const { turns } = await conn.conversation(terminal.id, 0n);
  const turn = turns.findLast((t) => t.kind === Turn_Kind.ASSISTANT);
  return turn && { name: worktree.name, agent: terminal.agent, text: turn.text, at: Number(turn.atMs) };
}

/** The last reply in worktree `id`; with none named, in the unread
 * worktree whose agent answered last, else Siri asks which. */
async function lastReply(conns: HostConnection[], id = ''): Promise<Reply> {
  const named = find(conns, id);
  const unread = conns.flatMap((conn) =>
    everyWorktree(conn.state.snapshot)
      .filter(({ worktree }) => isUnread(worktree))
      .map(({ worktree }) => ({ conn, worktree })),
  );
  const heard = await Promise.all(
    (id ? (named ? [named] : []) : unread).map(({ conn, worktree }) => lastSaid(conn, worktree).catch(() => undefined)),
  );
  const last = heard.reduce((a, b) => (b && (!a || b.at > a.at) ? b : a), undefined);
  if (last) return { say: `In ${last.name}, ${agentLabel(last.agent)} said: ${spoken(last.text)}` };
  if (!id) return { say: '', pick: true };
  return { say: named ? `${named.worktree.name} has no reply to read.` : 'ket couldn’t find that worktree.' };
}

function runWords(runs: Run[]): string {
  return runs.map((run) => ('runs' in run ? runWords(run.runs) : run.kind === 'break' ? ' ' : run.text)).join('');
}

/** A block as Siri reads it: code and tables are skipped, saying so. */
function blockWords(block: Block): string {
  switch (block.kind) {
    case 'code':
      return '(code skipped)';
    case 'table':
      return '(table skipped)';
    case 'rule':
      return '';
    case 'quote':
      return block.blocks.map(blockWords).join(' ');
    default:
      return runWords(block.runs);
  }
}

/** An agent's markdown as Siri reads it: the words, links as theirs, cut at
 * a sentence end near MOST_SPOKEN, saying so. */
function spoken(text: string): string {
  const words = markdown(text)
    .map((block) => blockWords(block).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map(sentence)
    .join(' ');
  if (words.length <= MOST_SPOKEN) return words;
  const cut = words.slice(0, MOST_SPOKEN);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return `${end > 0 ? cut.slice(0, end + 1) : cut} That’s the start of it.`;
}

/** Whether worktree `id` is waiting on a prompt, where typing and Enter
 * would answer it instead of reaching the agent. */
function prompting(conns: HostConnection[], id = ''): boolean {
  return find(conns, id)?.worktree.activity === Activity.BLOCKED;
}

/** Types `text` to the agent in worktree `id`, then Enter, as the chat's
 * composer sends it, holding the terminal only while it does. Never into a
 * waiting prompt, looked for again just before Enter. */
async function send(conns: HostConnection[], { worktree: id, text = '' }: Payload): Promise<Reply> {
  const found = find(conns, id);
  const terminal = found && agentTerminal(found.worktree);
  if (!found || !terminal) return { say: 'ket couldn’t find an agent there.' };
  const { conn, worktree } = found;
  const waitingSay = `${worktree.name} is waiting on a prompt. Answer it first.`;
  if (prompting(conns, id)) return { say: waitingSay };
  if (!(await conn.takeControl(terminal.id).catch(() => false))) return { say: `Another device is typing in ${worktree.name}.` };
  try {
    if (!(await conn.type(terminal.id, text))) return { say: 'Your desktop took control back.' };
    await wait(ENTER_AFTER_MS);
    if (prompting(conns, id)) return { say: `Not sent: ${waitingSay}` };
    if (!(await conn.type(terminal.id, '\r'))) return { say: 'Your desktop took control back. Not sent.' };
    return { say: `Sent to ${worktree.name}.` };
  } finally {
    conn.releaseControl(terminal.id);
  }
}

/** The projects work can start in, those hidden from the Worktrees screen
 * left out. */
async function projects(conns: HostConnection[]): Promise<Reply> {
  const each = await Promise.all(
    conns.map(async (conn) => {
      const hidden = await getHiddenProjects(conn.id);
      const mac = conns.length > 1 ? { mac: conn.state.host.name } : {};
      return (conn.state.snapshot?.projects ?? [])
        .filter((project) => project.id !== '' && !hidden.includes(project.id))
        .map((project) => ({ id: `${conn.id}/${project.id}`, name: project.name, ...mac }));
    }),
  );
  const all = each.flat();
  return all.length > 0 ? { say: '', projects: all } : { say: 'ket has no projects to start work in.' };
}

/** The project `id` names, on a Mac reached. */
function projectOf(conns: HostConnection[], id = '') {
  const at = id.indexOf('/');
  const conn = conns.find((c) => c.id === id.slice(0, at));
  const project = conn?.state.snapshot?.projects.find((p) => p.id === id.slice(at + 1));
  return conn && project ? { conn, project } : undefined;
}

/** Starts the project's own agent on `text` in a new worktree, as the New
 * task screen does. */
async function start(conns: HostConnection[], { project: id, text = '' }: Payload): Promise<Reply> {
  const found = projectOf(conns, id);
  if (!found) return { say: 'ket couldn’t find that project.' };
  const refused = await found.conn.startWork(found.project.id, text.trim());
  return { say: refused ? sentence(refused) : `Started in ${found.project.name}.` };
}

/** Puts `text` at the top of the project's backlog as a new note. */
async function note(conns: HostConnection[], { project: id, text = '' }: Payload): Promise<Reply> {
  const found = projectOf(conns, id);
  if (!found) return { say: 'ket couldn’t find that project.' };
  await found.conn.editBacklog(found.project.id, '', { save: { title: text.trim(), body: '' } });
  return { say: `Added to ${found.project.name}’s backlog.` };
}

async function heard(kind: string, payload: Payload): Promise<Reply> {
  const lock = await getLock();
  const locked = lock !== null && (payload.locked === true || lockUp(lock.afterMs));
  if (locked && kind !== 'waiting') return { say: 'Unlock your iPhone to use ket.' };
  const conns = await reach();
  switch (kind) {
    case 'waiting':
      return waiting(conns, locked);
    case 'prompts':
      return prompts(conns, payload.worktree);
    case 'answer':
      return settle(conns, payload);
    case 'worktrees':
      return { say: '', worktrees: worktrees(conns) };
    case 'reply':
      return lastReply(conns, payload.worktree);
    case 'send':
      return send(conns, payload);
    case 'projects':
      return projects(conns);
    case 'start':
      return start(conns, payload);
    case 'note':
      return note(conns, payload);
    default:
      // "gate": the lock and the Macs, before Siri asks for anything more.
      return { say: '' };
  }
}

/** Answers Siri from the moment the app starts. Called once, from index.ts. */
export function startSiri(): void {
  if (!native) return;
  native.addListener('onAsk', ({ id, kind, payload }) => {
    void heard(kind, payload)
      .catch((error: unknown) => ({ say: sentence(reasonOf(error)) }))
      .then((reply) => native.reply(id, JSON.stringify(reply)));
  });
  native.ready();
}
