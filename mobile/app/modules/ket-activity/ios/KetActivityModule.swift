// The Live Activities, as a module the app can call: one per paired Mac,
// started, kept current and ended by src/lib/live-activity.ts while the
// phone is connected, and drawn by targets/live-activity. Apple's tokens
// for them come out as events, for the app to give each Mac, which keeps
// the activity current with pushes once the phone is away.

import ActivityKit
import ExpoModulesCore

public class KetActivityModule: Module {
  /// The activities whose tokens and states are followed, by id: each once,
  /// however many times iOS lists it.
  private var followed = Set<String>()
  private var watching: [Task<Void, Never>] = []

  public func definition() -> ModuleDefinition {
    Name("KetActivity")

    Events("onStartToken", "onToken", "onState")

    OnCreate {
      Task { @MainActor in self.watch() }
    }

    OnDestroy {
      Task { @MainActor in self.watching.forEach { $0.cancel() } }
    }

    // Whether iOS lets ket show Live Activities: Settings has a switch for
    // them, of its own.
    Function("enabled") {
      ActivityAuthorizationInfo().areActivitiesEnabled
    }

    // The token a Mac starts an activity with, in hex: empty before iOS
    // 17.2, which has none, or until Apple hands one out.
    Function("startToken") { () -> String in
      if #available(iOS 17.2, *) {
        return Activity<KetActivityAttributes>.pushToStartToken.map(hex) ?? ""
      }
      return ""
    }

    // The activities still showing, with the Mac each follows and its
    // update token in hex, empty until Apple hands it out.
    Function("list") { () -> [[String: String]] in
      showing().map { ["id": $0.id, "host": $0.attributes.host, "token": $0.pushToken.map(hex) ?? ""] }
    }

    // Starts the activity that follows `host`, showing `view` (JSON), and
    // says its id. Only while the app is in front: iOS refuses it otherwise.
    AsyncFunction("start") { (host: String, view: String) async throws -> String in
      let content = try contentOf(view)
      // One ended a moment ago stays on the Lock Screen until it is
      // dismissed: it goes now, rather than stand under the new one.
      for old in Activity<KetActivityAttributes>.activities where old.attributes.host == host {
        await old.end(nil, dismissalPolicy: .immediate)
      }
      return try Activity<KetActivityAttributes>.request(
        attributes: KetActivityAttributes(host: host),
        content: content,
        pushType: .token
      ).id
    }

    AsyncFunction("update") { (id: String, view: String) async throws in
      let content = try contentOf(view)
      try await showing(id).update(content)
    }

    // Ends it on `view`, which stays on the Lock Screen that many seconds.
    AsyncFunction("end") { (id: String, view: String, dismissAfterSeconds: Double) async throws in
      let content = try contentOf(view)
      let dismissal = ActivityUIDismissalPolicy.after(Date(timeIntervalSinceNow: dismissAfterSeconds))
      try await showing(id).end(content, dismissalPolicy: dismissal)
    }
  }

  /// Follows the activities there are, the ones started from now on — a
  /// Mac's push starts them too — and the push-to-start token.
  @MainActor
  private func watch() {
    for activity in Activity<KetActivityAttributes>.activities { follow(activity) }
    watching.append(Task { @MainActor [weak self] in
      for await activity in Activity<KetActivityAttributes>.activityUpdates { self?.follow(activity) }
    })
    if #available(iOS 17.2, *) {
      watching.append(Task { @MainActor [weak self] in
        for await token in Activity<KetActivityAttributes>.pushToStartTokenUpdates {
          self?.sendEvent("onStartToken", ["token": hex(token)])
        }
      })
    }
  }

  @MainActor
  private func follow(_ activity: Activity<KetActivityAttributes>) {
    guard followed.insert(activity.id).inserted else { return }
    let id = activity.id
    let host = activity.attributes.host
    watching.append(Task { @MainActor [weak self] in
      for await token in activity.pushTokenUpdates {
        self?.sendEvent("onToken", ["id": id, "host": host, "token": hex(token)])
      }
    })
    watching.append(Task { @MainActor [weak self] in
      for await state in activity.activityStateUpdates {
        self?.sendEvent("onState", ["id": id, "host": host, "state": word(state)])
      }
    })
  }
}

/// The activities not yet ended or dismissed.
private func showing() -> [Activity<KetActivityAttributes>] {
  Activity<KetActivityAttributes>.activities.filter { $0.activityState != .ended && $0.activityState != .dismissed }
}

private func showing(_ id: String) throws -> Activity<KetActivityAttributes> {
  guard let activity = showing().first(where: { $0.id == id }) else {
    throw Exception(name: "ERR_KET_ACTIVITY", description: "That Live Activity has ended.")
  }
  return activity
}

/// The app's view, as the content the widget draws.
private func contentOf(_ json: String) throws -> ActivityContent<KetActivityAttributes.ContentState> {
  let view = try JSONDecoder().decode(KetActivityView.self, from: Data(json.utf8))
  return ActivityContent(state: KetActivityAttributes.ContentState(sealed: nil, view: view), staleDate: nil)
}

private func word(_ state: ActivityState) -> String {
  switch state {
  case .active: "active"
  case .ended: "ended"
  case .dismissed: "dismissed"
  case .stale: "stale"
  // iOS 26's `pending`: scheduled, not showing yet.
  default: "pending"
  }
}

/// A token as the Mac is given it, like the app's APNs token: lowercase hex.
private func hex(_ data: Data) -> String {
  data.map { String(format: "%02x", $0) }.joined()
}
