// Siri's way to the app's JS, which holds the Macs' connections: the App
// Intents in KetIntents.swift ask through SiriBridge, src/lib/siri.ts
// answers. Unlike the other modules here this is no pod: app.json's
// `experiments.inlineModules` compiles this folder into the app's own
// target, because App Intents are only found there, and Siri runs them in
// the app's process.

internal import Expo
internal import ExpoModulesCore
import React
import UIKit

class KetSiri: Module {
  func definition() -> ModuleDefinition {
    Name("KetSiri")

    Events("onAsk")

    // JS listens: the asks held until now go to it.
    Function("ready") {
      Task { @MainActor in SiriBridge.shared.listen(self) }
    }

    Function("reply") { (id: String, json: String) in
      let reply = (try? JSONDecoder().decode(Reply.self, from: Data(json.utf8))) ?? Reply(say: "")
      Task { @MainActor in SiriBridge.shared.settle(id, reply) }
    }
  }
}

/// What src/lib/siri.ts answers: what Siri says, and for a command that
/// goes on, what it asks next.
struct Reply: Decodable {
  var say: String
  /// Asked yes or no; a yes answers `prompt`.
  var confirm: String?
  var prompt: String?
  /// Siri asks which worktree.
  var pick: Bool?
  var worktrees: [WorktreeEntity]?
  var projects: [ProjectEntity]?
}

/// Hands each ask to JS and waits for its answer, PATIENCE at most.
@MainActor
final class SiriBridge {
  static let shared = SiriBridge()
  private static let PATIENCE: Duration = .seconds(10)

  /// The module, once JS listens; until then asks wait in `held`.
  private var module: KetSiri?
  private var held: [[String: Any]] = []
  private var waiting: [String: CheckedContinuation<Reply, Never>] = [:]

  /// Asks JS `kind`, with `payload` and whether the iPhone is locked: iOS
  /// keeps protected data out of reach then.
  func ask(_ kind: String, _ payload: [String: Any] = [:]) async -> Reply {
    startJS()
    let id = UUID().uuidString
    var payload = payload
    payload["locked"] = !UIApplication.shared.isProtectedDataAvailable
    let ask: [String: Any] = ["id": id, "kind": kind, "payload": payload]
    return await withCheckedContinuation { continuation in
      waiting[id] = continuation
      if let module { module.sendEvent("onAsk", ask) } else { held.append(ask) }
      Task { @MainActor in
        try? await Task.sleep(for: Self.PATIENCE)
        self.settle(id, Reply(say: "ket didn’t answer in time."))
      }
    }
  }

  func listen(_ module: KetSiri) {
    self.module = module
    held.forEach { module.sendEvent("onAsk", $0) }
    held = []
  }

  func settle(_ id: String, _ reply: Reply) {
    waiting.removeValue(forKey: id)?.resume(returning: reply)
  }

  /// Siri can launch ket in the background, where no scene connects, and
  /// so nothing starts React Native: it starts here, without a window, and
  /// a scene connecting later draws into the same instance. One already
  /// started is left as it is.
  private func startJS() {
    guard module == nil,
      let factory = (UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider)?.reactNativeFactory
    else { return }
    factory.rootViewFactory.initializeReactHost(
      launchOptions: nil,
      bundleConfiguration: factory.bundleConfiguration,
      devMenuConfiguration: factory.devMenuConfiguration ?? RCTDevMenuConfiguration.default()
    )
  }
}
