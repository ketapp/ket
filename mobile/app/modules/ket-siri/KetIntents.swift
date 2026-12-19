// ket's voice commands, as App Shortcuts: each phrase runs its intent in
// the app's process, which asks src/lib/siri.ts through SiriBridge and says
// what it answers. The phrases take no parameters: Siri asks its own
// follow-up questions — which worktree or project, what to say, yes or no.

import AppIntents

struct KetShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: WhatsWaitingIntent(),
      phrases: ["What's waiting on \(.applicationName)", "What needs me in \(.applicationName)", "\(.applicationName) status"],
      shortTitle: "What's waiting",
      systemImageName: "hourglass"
    )
    AppShortcut(
      intent: AllowIntent(),
      phrases: ["Allow it in \(.applicationName)", "Approve it in \(.applicationName)"],
      shortTitle: "Allow it",
      systemImageName: "checkmark"
    )
    AppShortcut(
      intent: DenyIntent(),
      phrases: ["Deny it in \(.applicationName)"],
      shortTitle: "Deny it",
      systemImageName: "xmark"
    )
    AppShortcut(
      intent: ReadReplyIntent(),
      phrases: ["Read the last reply in \(.applicationName)", "What did my agent say in \(.applicationName)"],
      shortTitle: "Read the last reply",
      systemImageName: "text.bubble"
    )
    AppShortcut(
      intent: SendMessageIntent(),
      phrases: ["Send a message with \(.applicationName)", "Tell my agent in \(.applicationName)"],
      shortTitle: "Send a message",
      systemImageName: "paperplane"
    )
    AppShortcut(
      intent: StartTaskIntent(),
      phrases: ["Start a task in \(.applicationName)", "Start new work in \(.applicationName)", "New task in \(.applicationName)"],
      shortTitle: "Start a task",
      systemImageName: "plus"
    )
    AppShortcut(
      intent: AddNoteIntent(),
      phrases: ["Add to my backlog in \(.applicationName)", "Add a note in \(.applicationName)"],
      shortTitle: "Add to the backlog",
      systemImageName: "note.text.badge.plus"
    )
  }
}

struct WhatsWaitingIntent: AppIntent {
  static let title: LocalizedStringResource = "What's waiting"

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let waiting = await SiriBridge.shared.ask("waiting")
    guard let prompt = waiting.prompt, let confirm = waiting.confirm else { return .result(dialog: "\(waiting.say)") }
    guard await confirmed(confirm) else { return .result(dialog: "Left it waiting.") }
    let allowed = await SiriBridge.shared.ask("answer", ["prompt": prompt, "allow": true])
    return .result(dialog: "\(allowed.say)")
  }
}

struct AllowIntent: AppIntent {
  static let title: LocalizedStringResource = "Allow it"

  @Parameter(title: "Worktree")
  var worktree: WorktreeEntity?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let (waiting, say) = try await waitingIn($worktree, worktree)
    guard let waiting, let prompt = waiting.prompt else { return .result(dialog: "\(say)") }
    // No read-back means Siri can't say all of what it allows.
    guard let confirm = waiting.confirm else { return .result(dialog: "Siri can't read all of that one out. Answer it in the app.") }
    guard await confirmed(confirm) else { return .result(dialog: "Left it waiting.") }
    let allowed = await SiriBridge.shared.ask("answer", ["prompt": prompt, "allow": true])
    return .result(dialog: "\(allowed.say)")
  }
}

struct DenyIntent: AppIntent {
  static let title: LocalizedStringResource = "Deny it"

  @Parameter(title: "Worktree")
  var worktree: WorktreeEntity?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let (waiting, say) = try await waitingIn($worktree, worktree)
    guard let prompt = waiting?.prompt else { return .result(dialog: "\(say)") }
    let denied = await SiriBridge.shared.ask("answer", ["prompt": prompt, "allow": false])
    return .result(dialog: "\(denied.say)")
  }
}

struct ReadReplyIntent: AppIntent {
  static let title: LocalizedStringResource = "Read the last reply"

  @Parameter(title: "Worktree")
  var worktree: WorktreeEntity?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let reply = await SiriBridge.shared.ask("reply", ["worktree": worktree?.id ?? ""])
    if reply.pick == true { throw $worktree.needsValueError("Which worktree?") }
    return .result(dialog: "\(reply.say)")
  }
}

struct SendMessageIntent: AppIntent {
  static let title: LocalizedStringResource = "Send a message"

  @Parameter(title: "Worktree")
  var worktree: WorktreeEntity?

  @Parameter(title: "Message")
  var message: String?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    // The lock and the Macs first, before Siri asks for anything.
    let gate = await SiriBridge.shared.ask("gate")
    if !gate.say.isEmpty { return .result(dialog: "\(gate.say)") }
    guard let worktree else { throw $worktree.needsValueError("Which worktree?") }
    guard let message, !message.isEmpty else { throw $message.needsValueError("What should I say?") }
    guard await confirmed("Send '\(message)' to \(worktree.name)?") else { return .result(dialog: "Not sent.") }
    let sent = await SiriBridge.shared.ask("send", ["worktree": worktree.id, "text": message])
    return .result(dialog: "\(sent.say)")
  }
}

struct StartTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "Start a task"

  @Parameter(title: "Project")
  var project: ProjectEntity?

  @Parameter(title: "Task")
  var text: String?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let gate = await SiriBridge.shared.ask("projects")
    if !gate.say.isEmpty { return .result(dialog: "\(gate.say)") }
    let project = try projectIn($project, project, gate.projects ?? [])
    guard let text, !text.isEmpty else { throw $text.needsValueError("What should the agent do?") }
    guard await confirmed("Start '\(text)' in \(project.name)?") else { return .result(dialog: "Not started.") }
    let started = await SiriBridge.shared.ask("start", ["project": project.id, "text": text])
    return .result(dialog: "\(started.say)")
  }
}

struct AddNoteIntent: AppIntent {
  static let title: LocalizedStringResource = "Add to the backlog"

  @Parameter(title: "Project")
  var project: ProjectEntity?

  @Parameter(title: "Note")
  var text: String?

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let gate = await SiriBridge.shared.ask("projects")
    if !gate.say.isEmpty { return .result(dialog: "\(gate.say)") }
    let project = try projectIn($project, project, gate.projects ?? [])
    guard let text, !text.isEmpty else { throw $text.needsValueError("What's the note?") }
    let added = await SiriBridge.shared.ask("note", ["project": project.id, "text": text])
    return .result(dialog: "\(added.say)")
  }
}

/// The project a task or note goes to: the one given, the only one there
/// is, or else Siri asks which.
private func projectIn(
  _ parameter: IntentParameter<ProjectEntity?>,
  _ given: ProjectEntity?,
  _ all: [ProjectEntity]
) throws -> ProjectEntity {
  if let given { return given }
  if all.count == 1 { return all[0] }
  throw parameter.needsValueError("Which project?")
}

/// The worktree whose prompt Allow or Deny answers: the one given, the only
/// one waiting, or the one Siri is told among several. With none, what
/// Siri says instead.
@MainActor
private func waitingIn(
  _ parameter: IntentParameter<WorktreeEntity?>,
  _ given: WorktreeEntity?
) async throws -> (WorktreeEntity?, String) {
  let reply = await SiriBridge.shared.ask("prompts", ["worktree": given?.id ?? ""])
  let all = reply.worktrees ?? []
  guard all.count > 1 else { return (all.first, reply.say) }
  let picked = try await parameter.requestDisambiguation(among: all, dialog: "Which worktree?")
  return (all.first { $0.id == picked.id }, reply.say)
}

extension AppIntent {
  /// Whether Siri heard yes to `question`: a no ends the request with an
  /// error.
  @MainActor
  func confirmed(_ question: String) async -> Bool {
    do {
      if #available(iOS 18, *) {
        try await requestConfirmation(dialog: "\(question)")
      } else {
        try await requestConfirmation(result: .result(dialog: "\(question)"))
      }
      return true
    } catch {
      return false
    }
  }
}

/// A worktree with an agent in it, on a paired Mac.
struct WorktreeEntity: AppEntity, Decodable {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Worktree"
  static let defaultQuery = WorktreeQuery()

  /// "<host id>/<worktree id>".
  let id: String
  let name: String
  let project: String
  /// For Allow and Deny: the prompt waiting in it, and how Siri asks
  /// before allowing it.
  var prompt: String?
  var confirm: String?

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: "\(project)")
  }
}

/// The worktrees with an agent, across the Macs ket can reach.
struct WorktreeQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [WorktreeEntity] {
    try await suggestedEntities().filter { identifiers.contains($0.id) }
  }

  func entities(matching string: String) async throws -> [WorktreeEntity] {
    try await suggestedEntities().filter { heard(string, in: $0.name) }
  }

  func suggestedEntities() async throws -> [WorktreeEntity] {
    await SiriBridge.shared.ask("worktrees").worktrees ?? []
  }
}

/// A project on a paired Mac.
struct ProjectEntity: AppEntity, Decodable {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
  static let defaultQuery = ProjectQuery()

  /// "<host id>/<project id>".
  let id: String
  let name: String
  /// Its Mac's name, when more than one answered.
  var mac: String?

  var displayRepresentation: DisplayRepresentation {
    guard let mac else { return DisplayRepresentation(title: "\(name)") }
    return DisplayRepresentation(title: "\(name)", subtitle: "\(mac)")
  }
}

/// The projects work can start in, across the Macs ket can reach.
struct ProjectQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [ProjectEntity] {
    try await suggestedEntities().filter { identifiers.contains($0.id) }
  }

  func entities(matching string: String) async throws -> [ProjectEntity] {
    try await suggestedEntities().filter { heard(string, in: $0.name) }
  }

  func suggestedEntities() async throws -> [ProjectEntity] {
    await SiriBridge.shared.ask("projects").projects ?? []
  }
}

/// Whether what Siri heard names `name`, case, spaces and dashes aside:
/// "billing retry" is billing-retry.
private func heard(_ words: String, in name: String) -> Bool {
  let bare = { (text: String) in text.lowercased().filter { $0.isLetter || $0.isNumber } }
  let said = bare(words)
  return !said.isEmpty && bare(name).contains(said)
}
