# Changelog

What changed in each release of ket, for the people using it. This file is the
only source: the release script files `Unreleased` under the new version, and
the same text becomes the update's notes, the app's What's new and the site's
changelog page.

Each release is `## <version> — <YYYY-MM-DD>`, with `- ` bullets under
`### New`, `### Improved` and `### Fixed`; a bullet runs on over indented
lines. Write for users: what they can now do or no longer hit, in plain
words; no internal names, no commit hashes. ket reads this file
(`ket_core::changelog`), so keep to that shape.

## Unreleased

### New

- On your phone, a Live Activity shows how many agents on each Mac are
  waiting on you, failed, running or unread, and which one needs you, on
  the Lock Screen, in the Dynamic Island and on the CarPlay Dashboard. It
  keeps up while the phone is locked, through the same end-to-end
  encrypted pushes as notifications.
- Ask Siri what's waiting on ket, allow or deny a prompt, hear an agent's
  last reply or send it a message, start a task in a project or add a note
  to its backlog, hands-free from CarPlay or AirPods. Allowing a prompt and
  starting a task always read back what you said and ask first.

### Improved

- On your phone, a long chat loads its earlier messages as you scroll up,
  where it used to stop at the most recent part. The time a chat started
  shows once you reach its first message, rather than over wherever the
  loaded part began.
- On your phone, a draft pull request shows Ready for review where Merge
  pull request would be, so you can tell it's a draft and mark it ready in
  one press.

### Fixed

- On your phone, pressing Merge pull request no longer closes the app.
- On your phone, Codex asking before it types into a command it left
  running can be answered there, showing what it would type. It used to
  send you to the terminal for every one.

## 0.4.0 — 2026-12-12

### New

- On your phone, Settings › Text size draws every screen's words at Small,
  Medium (as before), Large, Larger or Boomer. ket reopens to change it.
- On your phone, Merge pull request grows up into a menu of the ways the
  repository allows: merge commit, squash or rebase. Turn on Remember and
  the button says that way from then on, so one press merges; the chevron
  beside it brings the menu back. Remembered for each repository, on the
  phone. Open on GitHub moves to the pull request's ⋯ menu, leaving the
  foot to the one thing to do.
- A new theme, Void: Desk with the lights down. Every background is pure
  black, the text and colours are dimmer, and one neon blue is the
  brightest thing on screen. Your phone draws in it too.
- On your phone, a pull request no worktree has gets Address comments with
  agent in its ⋯ menu when reviewers asked for changes or left comments
  unresolved. ket checks its branch out in a new worktree on your Mac, gives
  that worktree's agent the comments and opens the worktree, and what the
  agent pushes updates the pull request.
- On your phone, an open pull request's ⋯ menu has Start a review: leave
  a comment on the whole pull request, and on someone else's, approve it or
  request changes. It's posted on GitHub as your account.
- Clicking a link in a terminal offers to open it in Safari, Brave or
  Firefox, each shown with its own icon, when it is installed and is not
  your default browser.
- On your phone, a worktree's pull request has a screen of its own. Tap
  Conversation and changes on the worktree's Pull request card. Its title,
  commits, review and checks sit in a card at the top, and its description
  in a card of its own, a size up. Reviews and comments follow as a chat, in
  the order they were written, each review thread on the lines it is about,
  and end on who merged it, or when it was closed.
  Tap the checks to see each one and how long it took. A second tab lists the files it
  changes, as GitHub has them, so work you haven't pushed doesn't show as
  part of it. Each file opens its diff, and the files reviewers still have
  threads open on are marked. It is for reading: replying comes later.
- On your phone, Worktrees has a PRs filter: the pull requests open in your
  projects, under each project's name, whether or not a worktree has their
  branch. Opened by me lists the ones your GitHub account opened, such as
  those your agents opened for you, and Open lists them all. Closed lists
  the ones you opened that were merged or closed in the last 30 days. Each shows
  how its checks and review stand, and opens the same pull request screen.
  Pull requests in the owner's other repositories, ones that aren't
  projects in ket, list under the project too, named by their repository.
  You can merge it there, update its branch, mark it ready for review or
  reopen it, whether or not a worktree on your Mac has its branch. Handing
  failed checks or review comments to an agent still needs its worktree.
  Pull the list down to ask GitHub again. A worktree's own screen lists the
  ones you opened in its project too, three at first, so the pull requests
  an agent opened from there are a tap away.
- An `npm run` command in a terminal is a link: click it to run it in a
  new tab, or copy it.

### Improved

- On your phone, a table in a chat keeps its first column in place while
  the rest scrolls sideways under it.
- On your phone, a command you send, like /compact or /clear, shows in your
  bubble as a code chip with its own mark. The `/` menu offers /effort to
  Claude too.
- On your phone, a chat scrolls on under its header, blurred and dimmed as
  it passes, instead of stopping at its edge.
- On your phone, a model, effort or mode you pick shows a spinner while your
  Mac puts it in.
- A background job's row in the sidebar no longer lights up or shows its
  command under the pointer, and still offers Stop and Open.
- On your phone, tapping Worktrees in the tab bar while you're on it takes
  the list back to All from whichever filter it was on.
- On your phone, copying a message, a code block, a background job's
  command, or a pull request's description or comment gives a light tap.
- Pull requests on your phone are quicker. Merging, updating, reviewing,
  marking ready or reopening one finishes about half a second sooner, a
  pull request opens about half a second sooner, and a project's pull
  request list loads about a second sooner when it has to ask GitHub.
- Merging a pull request from your phone shows it happening: the button
  turns into a spinning "Merging into main…", then a "Merged into main"
  note with a check and a tap, which floats away with the buttons. The
  merge button no longer comes back for a moment before they go.
- ket asks GitHub about your pull requests far less often. A project is
  checked every minute while its checks are running or you're looking at
  it, on your Mac or your phone, and every ten minutes once everything has
  settled. Closed pull requests and a repository's merge settings are
  asked for now and then instead of every minute.
- On your phone, the blocks that show how a change splits between lines
  added and lines removed are squares.
- On your phone, a worktree's terminals are tabs in a row under the bar,
  underlined like the filter on Worktrees, in place of the boxed strip
  beside Back. The bar names the worktree again, and a long row scrolls.
- Closing a file with unsaved changes asks first, with the usual Save,
  Don't Save and Cancel. A new file that has never been saved asks whether
  to save it, and Save goes on to ask where. Close Others and its siblings
  leave unsaved files open and say so.
- The sidebar's filter has Unread, as on the phone: it lists the worktrees
  whose agent has answered since you last looked, and any you marked
  unread. One you open from it stays in the list, faded, until you change
  the filter. All is no longer a segment: press the lit one again to list
  everything.
- On your phone, a chat that picks up again after six hours or more of quiet
  says when, over the message that picked it up: "Yesterday 9:03 AM", as
  Messages does. Not for Grok chats, which keep no times.
- On your phone, each window in the Usage tab is a bar rather than a ring,
  with when it resets beside its name. The bar warms as it fills: grey while
  there is plenty left, then yellow, orange and red from 70%.
- On your phone, the mark beside a message you send moves with it: the ring
  turns while it sends, the clock flashes while it waits in the
  agent's queue, and the tick draws itself once it arrives. The bubble takes
  a touch of the same colour, amber while queued and red if it never
  arrived, and fades back as the message goes in.
- On your phone, the stars behind a blackout are something to play with.
  Tilt the phone and the near ones slide further than the far ones, and the
  whole sky turns slowly. Tap for a ring of colour that lights each star it
  crosses and leaves a green afterglow, like an old tube, or swipe to throw
  a shooting star. They hold still under Reduce Motion.

### Fixed

- On your phone, the sheet that says an agent ran out of usage closes again
  with Close or Wait for it, so you can leave its chat.
- On your phone, the Compacting conversation line no longer cuts off its
  last letter.
- On your phone, your own snippets show over the chat's box every time.
  A chat opened while the phone was still connecting to your Mac showed only
  the built-in replies until you opened it again.
- A Claude session whose subagents ran into a usage limit with it no longer
  reads as working once it stops, so you can switch its model and carry on,
  on your phone or your Mac.
- On your phone, a message to Codex is sent again. Since Codex 0.174 it sat
  in Codex's box unsent, and the chat said it wasn't delivered.
- On your phone, a worktree's Pull requests card and the PRs filter show
  what they last read at once, instead of loading again each visit. They
  read again each minute while you look, and as soon as you merge one, so
  a pull request merged anywhere shows as merged.
- On your phone, a pull request you just merged or closed shows as Merged or
  Closed in the lists, instead of still open with its checks passed.
- A project your GitHub account can't see says so, instead of GitHub's
  "Could not resolve to a Repository".
- On your phone, a chat you come back to after its session has run on for
  a long while opens on its newest messages. Before, it replayed everything
  said since you last looked, a little at a time, for minutes.
- Codex's usage shows when ket is opened from the Dock or Finder. Before, it
  said usage was unavailable if Codex was installed somewhere only your
  terminal looks, such as `~/.local/bin`.
- The question before clearing a worktree's build output stays short. It
  names up to three folders and counts the rest, a deeply nested folder's
  long path is no longer spelled out, and a long branch name is shortened.
- In a project's settings, a long repository name under GitHub account sits
  on its own line, lined up with the words above it, instead of wrapping
  under the check mark.
- A permission prompt from one of Claude's subagents, including one
  running in the background, can be answered from your phone. Before, the
  phone said the worktree was waiting on you but had nothing to answer.
- Address comments with agent could fail to read a pull request's review
  comments, on your Mac and on your phone, and hand the agent nothing.
- When Claude runs out of one model, such as Fable, ket says which model
  and offers your other models first: Switch model on your phone, and a
  choice of model in the question on your Mac. Before, it read as Claude
  being out of usage altogether, and stayed that way after you changed
  model.
- On your phone, a Claude chat started in Auto or another mode shows that
  mode on its pill from the first message, rather than the sliders that
  mean the mode isn't known.

## 0.3.0 — 2026-11-26

### New

- See what your agents left running in the background. A build, a test run
  or a dev server an agent started and moved on from now hangs under its
  worktree in the sidebar, with how long it has run and the port a server
  is on, and the agent's tab counts them. Hover one to stop it, or to open a
  server in the worktree's browser. Finished ones stay a few minutes with
  how they ended. Works for every agent; Claude's also say what each is for.
- On your phone, a chat whose agent has something running in the background
  says so under its title. Tap it to see what is running and stop any of it.
- Blackout hours: in Settings › Devices, set hours when ket shuts off on
  every paired phone and tablet. During them a device shows only when ket
  comes back: no chats, no terminals, and notifications wait for the end
  unless you choose to keep them coming. Your agents keep working, and only
  the Mac can let a device back in early.
- A Claude or Codex tab shows a small ring once its conversation fills 80%
  of the model's context window, orange and then red from 90%. Hover it to
  see how many tokens are in use. Nothing shows below 80%.
- Agents can close the browser tab they opened with `ket browser close`,
  and ket now tells them to once they're done with it, so their tabs stop
  piling up and holding memory.
- Automations: work that starts itself. In the New worktree dialog, Start ▾ →
  Schedule… runs the prompt once at a time you pick, or every day, every
  weekday, on chosen days or every hour, each time in a new worktree or in
  one you choose; with no agent picked, the prompt is a command typed into
  a terminal. ket starts them even with its window closed. A start the Mac
  slept through runs once when it wakes, if it isn't too late, and one is
  skipped while the last run is still working. The Automations dialog —
  from the sidebar's ⋯ menu, the palette, or the status bar's clock, which
  shows the next start — lists them, shows each one's runs, and edits,
  pauses, starts or deletes one; a start that didn't happen says so.
  `ket automation` does the same from a terminal, and on the phone, the
  Macs sheet's Automations lists a Mac's, to pause one, start it now or
  delete it.
- The phone tells you when an agent's plan runs out mid-task, and again
  when the limit has reset: "Codex has reached its usage limit and resets
  in about 2 hours." in place of a bare "finished", then "Codex's limit has
  reset." once it can carry on. Both follow a new switch, A plan runs out,
  in the phone's Settings › Notifications. The reset is said where the
  agent reports one, which Claude and Codex do.
- A chat on the phone whose agent ran out of usage says so in a sheet over
  it, with when the limit resets and a bar counting down, and a line in
  place of the message box (above it, when the agent names no reset or
  only one model ran out, so you can try again). Use Claude (or whichever
  agent still has plan left) shows exactly what that agent will be told
  about the task — just the task, the recent conversation, or all of it —
  and sends it only when you say, in the same tab or a new one beside it. The chat then follows
  the new agent. Needs ket open on the Mac, and a phone allowed to start
  sessions.
- On the Mac, opening a tab whose agent ran out of usage asks the same
  question, in the same kind of dialog as a session gone cold: when the
  limit resets, Wait for it, or Use Claude, which shows the brief, lets you
  choose how much it carries and where it opens, and sends it only on
  Send.
- The phone tells you when an agent is waiting on you, finishes or fails,
  or a pull request's checks fail, even with ket closed: your Mac sends
  the notifications you chose in the phone's Settings › Notifications
  through ket's push service, sealed on the Mac so only your phone can
  read them. A Mac sends one only while the phone isn't connected to it,
  and only if it is still so 20 seconds later, so a prompt answered at the
  Mac doesn't buzz the phone too. While you're using the Mac it holds them,
  and once it has gone two minutes untouched it sends what is still so. Tap one to open its chat, and Back
  goes to Worktrees from there; one that's no
  longer so is taken back when the phone next hears from that Mac.
  Settings › Devices on the Mac marks the phones it notifies, and its Send
  test button pushes one a test notification at once and says what Apple
  made of it. `push = false` under `[phones]` in ket's config turns it off.
  The phone app now needs iOS 17 or later.
- A worktree whose agent has answered wears a dot until you look: showing
  its tab on the Mac, or opening its chat or terminal on the phone, clears
  it everywhere. Sending it a message does not.
- Mark a worktree as unread to come back to it: Mark as Unread is in its
  right-click menu on the Mac and in the menu you get by holding its row on
  the phone. Its row gets the dot again and shows under the phone's Unread
  filter until you next go to it, on either. On the Mac, an unread
  worktree's name is in bold as well.
- When the phone app hits an error, the screen says so and offers Try
  again instead of closing, and the app keeps a report you can share from
  Settings › About › Error reports. Nothing is sent anywhere unless you
  share it.
- Mute a kind of flag in the Network view, such as emails or IP addresses:
  press Mute on its alert, use the bell on a flagged request, or turn it off
  under Flags in Settings › Network. A muted kind no longer raises alerts or
  tints requests. Requests are still logged in full, and turning the kind
  back on brings its flags back.
- A Claude session you give a colour with `/color` wears it in ket: its
  worktree's row in the sidebar shows Claude's mark on a tile of that colour,
  with the name in it, however the sidebar is sorted, and so do its rows on
  the phone.
- Give a project its own favicon or logo: choose an image in its settings,
  and its badge shows the picture in the sidebar and everywhere else ket
  draws it on the Mac. Remove it to go back to the icon. The phone still
  shows the icon or letter.
- Rename a worktree from the phone: Rename… is in the menu you get by
  holding its row, and in the menu on its screen. As on the Mac, it changes
  the name ket shows, not the branch or the folder.

### Improved

- On your phone, the Usage tab has the same header as Worktrees: your Mac's
  name to switch Macs, the secure line, and Start. Each agent's plan is a
  card with one row per window, a ring showing how much is used. A session
  that ran out of usage is listed at the top, with Switch to hand its task
  to another agent.
- On your phone, Needs you has the same header too. Each prompt is a card
  led by its worktree, with round Allow once, Always and Deny buttons, and
  failed worktrees sit in one card under them. With nothing waiting, the tab
  shows a short note in place of the animated planet.
- On your phone, Settings works like iOS Settings: ket's name and version
  at the top, then a row each for Paired desktops, Notifications, Security
  and About saying how it is set, each opening its own screen with the
  full details.
- On your phone, an unread worktree looks as it does on the Mac: its agent's
  logo turns pink with a pink dot on its corner, and its line starts with
  "Unread". The separate dot at the end of the row is gone.
- On your phone, a chat says when it began over its first message, as
  Messages does: "Today 2:14 PM", "Yesterday", or the date. Claude,
  Codex and Grok sessions; needs ket on the Mac updated too.
- On your phone, an OpenCode chat no longer shows a pill that only said
  "Build": ket can't read OpenCode's model yet, so the pill waits until it can.
- Text is drawn with macOS's font smoothing, as other Mac apps draw it, so
  small light text on a dark theme is crisper instead of thin and grey,
  in the terminal most of all.
- The sidebar's worktree and project names, and the lines under them, now
  follow Settings' UI font size instead of staying the same size.
- A worktree's row in the sidebar ends in a quiet merge mark while it has
  work not yet on main: grey for uncommitted changes, fainter for commits
  not merged yet. Commit and merge itself moved to the row's right-click
  menu.
- A worktree's size now sits after its name, and turns yellow past 2 GB and
  red past 4 GB, when it shows without hovering. The subagent fold moved
  beside the name too, and a missing or deleting worktree says so at the
  start of its second line.
- On the phone, a worktree's changes are easier to size up: each file shows
  its line count beside five green and red blocks, as GitHub draws them, and
  the whole change gets ten. Merge and Pull request under them are now the
  same width.
- The sidebar's worktree rows have room for longer names: the state moved
  off the end of the row onto the agent's logo, which takes the state's
  colour and wears a small dot that breathes while the agent works and
  beats while it waits on you. The line under the name now leads with a
  word in that colour where there is one to say: Needs you, Failed,
  Rebasing, or Unread in pink for an answer you haven't read. Unread is
  pink on the phone too.
- Menu items that open a dialog no longer end in "…".
- On the phone, the Worktrees screen is redrawn to hang together: each
  project's worktrees share one card under the project's name, each led by
  its agent's logo in its state's colour, green while it works and blue
  while it waits on you. All, Active, Unread and Ready are tabs, each with
  its own icon. Every prompt waiting on you is a row of its own with an
  Answer button; hold it to allow once. How the phone reaches your Mac
  shows under its name: Secure · Wi-Fi, Tailscale or Relay.
- On the phone, the lines a worktree adds and removes sit quietly at the end
  of its row: small, grey and without colour, with thousands shortened, as
  in +1.3k −312.
- On the iPhone, code in an agent's reply sits on a rounded chip as tall as
  its letters, with room at each end, instead of a square block the height
  of the line. Code that wraps gets a chip on each line, and the fill stops
  at the last letter rather than running on to the edge.
- On the phone, holding a worktree offers Merge into its base, above Open
  pull request, whenever it has work to land and no pull request open.
- On the phone, whatever you press fades under your finger instead of
  turning grey: rows, menus, sheets, buttons, chips and keys alike. A
  project you hold stays in sight with no grey box behind it, and project
  headings stand a little taller.
- On the phone, Settings shows whether each paired desktop is connected: a
  green dot when it is, a red ring when it's offline. Pairing another is a
  small Pair button beside the heading, not a white button under the list.
- On the phone, what you type in a chat stays there until you send it:
  leave the chat, close the app, or update it, and the words are back in
  the field when you return. Each chat keeps its own.
- On the phone, the `/` button and the reply and snippet chips over a
  chat's message field fold away while the agent is at work, from the
  moment you send, so the conversation gets their room. They come back
  when it's done.
- On the phone, a worktree whose agent is at work is a row like the rest:
  the black box around its latest step is gone, and the step is the line
  under its name.
- On the phone, every surface shares one look on every screen: cards,
  menus, sheets, the tab bar, pills, fields, tracks, keys and outlined
  buttons have the same fills and one quiet hairline, a step lighter than
  what it surrounds.
- On the phone, every grey comes from one ramp of eight, drawn from the
  theme's own surface and text: more contrast between the screen, its cards
  and what sits on them, brighter secondary text, and no more near-identical
  greys side by side. The Codex mark and a project with no colour use the
  same greys.
- The browser tab's toolbar is calmer. Go is now an arrow inside the
  address bar that appears once you've typed somewhere new (Return still
  works), and the camera is labelled Screenshot.
- The branch field in New worktree shows just the branch icon and name.
- On the phone, the worktree button in a chat's header wears a small dot
  while the worktree has changes that aren't committed yet.
- The phone app opens with ket's mark drawn in characters, the way the
  Connecting picture draws its planet: it splits into faint copies, snaps
  back into one, and dissolves as the app comes in.
- Browser tabs no longer let Chromium contact Google in the background: no
  install-tracking ping, no downloaded add-ons or AI models, no sync, no
  Safe Browsing or translation lookups, and Chrome's AI features and the AI
  APIs it gives pages are off. Pages that need DRM video won't play it.
- Hold the phone’s Waiting on you banner to approve a single plan or allow
  a single permission once. When several prompts are waiting, hold to
  open them in a sheet and answer each right there.
- The phone app now runs on iOS and Android only. Open Pair a desktop
  to scan the Mac's QR code or paste the pairing code.
- The phone's chat header is just the worktree's name: the running, waiting
  or starting word above it repeated what the chat already shows. An agent
  that failed says so in the note under the header instead.
- Coming back to the phone app is quicker: it keeps its connection to your
  Mac when that still works, instead of reconnecting every time, so a chat
  shows what is new straight away. A connection that died while the app was
  away is replaced sooner too.
- The phone's Worktrees filters are now All, Active, Unread and Ready.
  Unread lists the worktrees whose agent has answered since you last
  looked; Ready lists quiet ones with commits, changes or an open pull
  request to land. What waits on you stays on the Needs you tab.
- On the phone, a worktree's status draws the agent's backticks as code and
  its asterisks as emphasis, instead of showing the marks.
- On the phone, a chat's notes, such as "Switched to Extra high" or
  "Copied", show in a capsule under the header, over the conversation,
  instead of in a line above the composer that ran into the chat. Tap one
  to put it away.
- On the phone, a back gesture from Usage returns to Worktrees.
- Chats on the phone open faster, onto their newest messages, and a long
  conversation no longer slows the chat down: only what is on screen is
  drawn.
- On the phone, a project's heading stays at the top of the list while you
  scroll through its worktrees.
- On the phone, a backlog note's priority picker opens as a menu under its
  button, with the current priority ticked, instead of a list that pushed
  the notes down.
- ket asks about a cold session by what re-caching it costs, not by its
  size: from $2 at API prices unless you pick another amount, $1 to $10,
  in Settings › Economy.
- Sorted by status, worktrees with the most recent prompts, finished turns
  or requests for input appear first within each status, in both the expanded
  and collapsed sidebar. Individual tool calls leave that order steady.
- Project settings is laid out in two columns, how the project looks beside
  how it behaves: on/off settings are switches, the icon has its own menu
  you can filter by name, and an ⓘ beside each setting says what it does.
  Remove project is in the project's menu.
- Add project is laid out the same way, under the folder you choose, and
  can give the new project its own image too.
- Every dialog has a ✕ in its top-right corner that closes it, the same
  as Cancel or Escape.
- Project badge pictures are redrawn from an icon set made for small sizes,
  so they read more clearly in the sidebar and on the phone. The telescope
  is now a magnifying glass and orbit a ringed planet.
- ket's download is smaller: it carries only the two fonts it uses, Fira
  Code and Geist. If you picked Monaspace, Mona Sans, Geist Mono or Atkinson
  Hyperlegible Mono in Settings, install it on your Mac to keep using it.
- Branch names, numbers and labels are set in Geist on the Mac and the
  phone, with numbers that keep their width as they change. Fira Code stays
  for the terminal, the editor and code.
- The sidebar gives its projects and worktrees more room.
- Sorted by status, the sidebar lists each worktree with just its name and
  its project, with more space between rows.
- Start fresh on a session that went cold clears it in the same tab, as
  `/clear` does, rather than opening a new tab beside it, and on the phone
  the chat moves to the new conversation. The old one stays in `/resume`,
  and anything left typed in the box is cleared first, for Up to bring back.
- Settings opens taller and a little wider, so a long section shows more at
  once.

### Fixed

- A Codex task started from your phone no longer gets stuck on Codex's
  "update available" screen: ket starts Codex with its update check off.
- With merge confirmation turned off, Commit and merge on a worktree that
  wasn't selected merged the selected one instead. It merges the one you
  asked for.
- The sidebar's filter sits on one line with the tabs beside it, and a
  project tinted for launching its agent with its own command stops short
  of the sidebar's edges, in line with the filter. Before, the filter sat a
  few points low and the tint ran edge to edge. A pinned project's glow
  lines up with the filter too, with its badge centred in it.
- A project's colour swatches span their column, so each row ends level
  with the hex field below. Before, they stopped short of it. The picker's
  label, tip and messages now spell it "color".
- Tall dropdowns keep their trigger visible so you can click it again to close them.
- With an iPhone tab split beside a terminal, the pointer over the terminal
  stays steady. Before, it flickered between the text cursor and the arrow.
- In a narrow iPhone or Android tab, the device's name, version and
  "booted" give way to the buttons beside them, the name last. Before, they
  ran on under the buttons and the name was the first to go.
- A long link in a terminal is underlined all the way to its last
  character. Before, the underline could stop a character short.
- On the phone, swiping a table or a code block in a chat sideways only
  scrolls it. Before, it could take you out of the chat. A chat now goes
  back from a swipe at the screen's left edge, not from anywhere.
- On the phone, the fields in New task run the sheet's full width, in line
  with the prompt and the button under them, and a sheet's close button
  lines up with what is in it.
- On the phone, Worktrees in the floating tabs opens Worktrees from Usage.
  Before, it went back to whichever tab you'd opened Usage from.
- On the phone, the first tap after typing works. Before, Send, +, Back
  and the rest could need a second tap once the app had been open a while.
- An agent that runs another one from its shell, such as Codex asking
  `claude -p` for a review, gets its tab back when that run ends. Before,
  the tab stayed on the finished run, and the agent's own permission prompts
  after it raised no notice and no change of status, on the Mac or the
  phone.
- A long message sent from the phone reaches Claude whole. Past about a
  thousand characters, only its last few lines arrived. And a message with
  pasted text in it now shows in the phone's chat as it was sent, instead of
  going missing or showing Claude's paste marks.
- The New worktree dialog closes as soon as you press Start. Branch checks
  and checkout progress appear in the sidebar, and a pending start can no
  longer close another dialog you open.
- Codex chats on the phone offer `/clear` in the slash menu to start a fresh
  conversation in the same chat without opening the terminal.
- The phone chat uses short model names in its message field, such as “Message qwen”.
- A browser tab an agent opens in a worktree you aren't looking at no longer
  keeps drawing as if it were on screen, using CPU and graphics memory until
  you first show it.
- On the phone, Usage shows its cards the moment you open it, instead of a
  note saying no desktop is paired for a moment first. A note that there's
  nothing to show waits until that's known.
- A Codex tab whose plan ran out mid-turn no longer reads "working" for
  good: Codex reports nothing when a turn fails, so ket now reads the end
  of the turn from Codex's own session file.
- Discarding a file's changes and sending feedback close as you click, and
  a notification says how it went; feedback that doesn't go keeps its
  draft. The Merge and Open Pull Request dialogs, and Add Project's folder
  choice, no longer hold the window while git is read: the menu goes at
  once and the dialog fills in as the answers arrive.
- Renaming, pinning or changing the economy of a worktree, and pinning,
  hiding or showing a project, take effect the moment you choose them —
  the rename dialog closes as you press Enter — instead of after a pause
  while the sidebar was rebuilt. If one can't be saved, a notification says
  why and nothing changes. Deleting a worktree closes its dialog at once
  too: the row says "deleting" until it's gone, and the dialog comes back
  only if there's work it would lose.
- ket no longer stops taking keys after a browser tab or the iPhone
  simulator lets go of the keyboard. Every key in a terminal beeped and
  went nowhere until ket was restarted; ket now takes the keyboard back.
- Desktop right-click submenus stay beside the row that opens them, even
  when the menu opens above or to the left of the pointer.
- A Codex task no longer stalls when Codex asks to review new or changed
  hooks before it starts: the phone asks instead, with Trust all and
  continue or Continue without trusting, and the task goes in once it is
  answered. Before, the question sat in Codex's terminal and the task was
  never sent.
- The phone chat's + menu shows on the first tap. Sometimes the + turned to
  × with no menu drawn, and only tapping it again and again brought it up.
- Tapping a worktree twice on the phone opens its chat once: Back no longer
  has to step through a second copy of the same chat, terminal or worktree.
- The phone keeps the pairing code field and Pair button above the keyboard.
- Changing Claude's model from the phone no longer says Claude is busy when
  it is waiting at its prompt in a new session, or in one that has just been
  compacted or started fresh.
- A Grok chat on the phone that stopped on an error, such as running out of
  usage, now ends with Grok's message saying so instead of just stopping.
- On the phone, with the keyboard up, a chat scrolled behind the message
  field no longer shows through it under a dark band.
- An OpenCode chat on the phone now says when OpenCode is trying its model
  again, as a local model reading a long conversation often makes it, and
  when a step ended on an error, such as Ollama not running, instead of
  showing nothing.
- When a Codex subagent asks permission, the phone shows the prompt to
  answer, with a notification, instead of only marking the subagent blocked.
- On the phone, a subagent's name starts on the same edge as its worktree's,
  and its waiting word sits with the worktree's.
- Codex's folder trust question can be answered from the phone, and the
  first message stays queued until you answer it, even after two minutes.
- A Codex subagent no longer reads “waiting” after its prompt was declined
  or its turn was interrupted, when there was nothing left to answer.
- A new worktree’s task waits through Codex’s update picker and restart
  instead of accepting Update now and losing the prompt. If Codex changes
  screens during submission, ket stops and keeps the prompt in the error details.
- A new worktree’s task is sent to Codex again. ket typed it in, then refused
  to press Enter and said “Codex changed screens. Your prompt was not
  submitted.”
- After Start fresh on the phone, attaching the tab to a background session
  shows that conversation instead of leaving the chat empty.
- Start fresh from the phone clears the chat even before the new session
  has any messages, and wakes an inactive Mac window to handle the request.
- On the phone, answering a prompt that was already answered clears its card,
  waiting status and notification instead of offering the same prompt again.
- Agent Permissions in Settings now applies to new and resumed Codex terminals:
  Yolo lets Codex act without approval prompts, and Manual restores its normal
  workspace sandbox and approval prompts.
- The sidebar's subagent tree keeps a continuous line from its parent through
  each branch, without gaps between the connectors.
- OpenCode `/clear` and `/new` clear the phone chat too: the old conversation
  no longer stays on screen after the terminal goes back to home.
- A session Claude Code compacted while it sat idle is no longer said to
  have gone cold at its size from before: ket counts what the compaction
  left, which is seldom enough to ask about.
- Claude, Codex and OpenCode wear their own logos in ket, on the Mac and
  the phone: Claude's spark, OpenAI's logo for Codex, and OpenCode's mark in
  one colour.
- Removing ket's hooks from your agents says when an agent's settings file
  could not be read, instead of saying ket is still in it.
- The file where ket's hooks keep agent updates for later no longer grows
  without limit: it skips updates from agents ket didn't start, which ket
  never used, and stops at 8 MB, even if ket is deleted with its hooks
  still in place.

## 0.2.0 — 2026-11-12

### New

- Run coding agents in parallel across your projects, each in its own Git
  worktree: a separate checkout on its own branch, where the agent can change
  files without touching your main checkout. The sidebar lists each
  project's worktrees and what their agents are doing. ket runs on Macs with
  Apple silicon and macOS 13 or later.
- On first launch, ket lists the coding agents it finds on your Mac and
  helps you install or sign in to one, then add your first project.
- Start a task by writing a prompt in the New worktree dialog, and ket makes
  a worktree with a branch named from the prompt and starts the agent on it
  with the model and effort you pick. Leave the prompt empty for a worktree
  with a shell.
- ket starts the coding agent you already use, such as Claude Code, in a
  terminal tab of the worktree, and you can add any other agent by its
  command in ket's config file. For Claude Code, Codex, Grok and OpenCode,
  the sidebar shows which agents are working and which are waiting on you,
  and ket posts a macOS notification when one stops on a permission prompt
  while you're in another app.
- Run a model on your Mac as a coding agent. In Settings → Agents → On this
  Mac, ket lists the Ollama models that can work as agents and offers
  downloads that fit your Mac's memory, then runs the model through
  OpenCode, which ket limits to your Mac's Ollama.
- Send a prompt to any project from wherever you are with the quick prompt
  (⌘⇧P), into one of its worktrees or a new one. Dictate it if you'd rather
  speak; for common languages, your Mac transcribes it without sending the
  audio anywhere.
- Keep a backlog of notes for each project, and press Start to give a note
  to an agent in a new worktree. Turn on GitHub sync in a project's settings
  and ket keeps its notes in step with its open issues.
- Put an idle agent to sleep from a worktree's menu to free its memory while
  its tab stays open, and wake it into the same conversation. Turn on
  automatic sleep in Settings → General and choose how long ket waits.
- Open the Git panel to see a worktree's uncommitted changes and what its
  branch would bring into its base, and click a file for its diff. Pick
  lines in a diff to comment on them, then send your comments to the agent
  as one message.
- Merge a worktree from its row: ket commits its changes after showing you
  the files, and merges the branch into its base in your main checkout. If
  git finds a conflict, ket aborts the merge and leaves your checkout as it
  was, and you can choose Merge with agent to have the worktree's agent
  finish the job.
- Push a worktree and open a pull request as the project's GitHub account,
  from the worktree's menu or the merge dialog, once you sign in under
  Settings → GitHub. The worktree's row then shows the pull request's
  checks, red when one fails. Choose Fix checks with agent or Address
  comments with agent to send the agent what to fix.
- Each worktree has its own tabs, which you can split into panes. Terminals
  keep running after you quit ket, and ket reattaches them when you open it
  again.
- Browse and search a worktree's files from the right panel, then edit a
  file or view an image in a tab. Press ⌘P to find a file, or type :122
  there to jump to line 122 of the file you have open.
- Open a browser tab beside your agents to watch the app they build. Tabs
  run Chromium, and each worktree keeps its own sign-ins and site data. The
  code button opens DevTools in a separate window, and the camera button
  sends a screenshot of the page to the worktree's agent.
- Agents can drive their worktree's browser tab with the ket browser
  command, clicking and typing in a page with real mouse and keyboard events
  and reading what it logged. They can save a screenshot, or record a video
  of the tab to show you what happened.
- Open the iOS Simulator or an Android emulator as a tab beside the agent
  building your app, and press ⌘S to send the agent a screenshot. You need
  Xcode or the Android SDK installed.
- See in the header how much of your plan each agent has used and when it
  resets, for Claude Code, Codex and Grok, and for OpenCode Go once you add
  its key. The status bar shows the memory and CPU that ket and your agents
  use; click it for the last ten minutes, by agent and terminal.
- Set a worktree's Economy level, from Off to Max, to ask Claude Code or
  Codex to write less, and ket estimates what each session cost and what
  Economy saved. Reopen a Claude Code session whose prompt cache has expired
  and ket tells you what resuming it costs, and offers a fresh session
  beside it.
- Turn on Log what agents send in Settings → Network, and ket keeps what
  Claude Code and Codex send to their model providers on this Mac for five
  days. The Network view lists the requests from agents you start after that
  and flags any that carried something shaped like a secret or a personal
  identifier, such as an API key or a card number. From a flagged request
  you can stop agents reading the file it came from.
- Pick a theme and choose the interface and code fonts in Settings →
  Appearance. Give a project a colour and a glyph for its badge, and pin it
  to the top of the sidebar or hide it from its right-click menu. A hidden
  project comes back while one of its agents needs you. Save prompts you
  reuse as snippets and send them to an agent with ⌘/.
- ket tells you when a newer version is out, with a Download button that
  opens the download page. It looks on the schedule you pick in Settings →
  General, and Check now there looks straight away.
- Use the ket command to script what the app does, from adding projects to
  opening pull requests, and agents in ket can run it too, so you can ask
  one to read the backlog or start a task. For a bug report, choose Help →
  Export Diagnostics, or run ket diagnostics if the app won't open, and ket
  saves a zip with passwords and API keys taken out.
- Settings → Devices pairs the ket app for iPhone and iPad, which isn't on
  the App Store yet.
