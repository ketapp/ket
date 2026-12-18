// The Live Activity's types, declared identically here and in the widget
// that draws it (targets/live-activity/KetActivityAttributes.swift). They
// are two copies because the app's module and the widget build apart, and
// ActivityKit matches them by name and by what they encode: change one,
// change the other the same way.
//
// No Expo here, so this file type-checks against the iOS SDK alone.

import ActivityKit

struct KetActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// The view sealed by the Mac (a push): HPKE, info "ket activity v1", base64. Nil when `view` is set.
    var sealed: String?
    /// The view itself, when the app set it on the phone.
    var view: KetActivityView?
  }

  /// The Mac it follows: its host id, base64url, as the app names hosts (`conn.id`).
  var host: String
}

/// How many of a Mac's worktrees are waiting on you, failed, running or
/// unread, and the one that needs you: `viewOf` in src/lib/live-activity.ts,
/// and what the Mac seals into its pushes.
struct KetActivityView: Codable, Hashable {
  var v: Int
  var waiting: Int
  var failed: Int
  var running: Int
  var unread: Int
  /// The first worktree waiting, else the first that failed.
  var needs: Needs?

  struct Needs: Codable, Hashable {
    var worktree: String
    /// "wants to run", "has a question", "failed".
    var says: String
    /// The command or subject the prompt is about, cut short.
    var code: String?
  }
}
