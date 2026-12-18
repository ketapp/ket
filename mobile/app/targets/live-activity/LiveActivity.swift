// ket's Live Activity: one per paired Mac, with how many of its agents are
// waiting on you, failed, running or unread, and the one that needs you
// underneath — on the Lock Screen, in the Dynamic Island, and as the small
// family in CarPlay and on the Watch. Design A, Tally.
//
// The app starts it and keeps it current while it is connected to the Mac
// (src/lib/live-activity.ts), setting the view itself. Once the phone is
// away the Mac carries on with pushes, the view sealed to this phone's push
// key, and Sealed.swift opens it.
//
// The faces are the app's own, Geist and Fira Code, linked into fonts/ from
// the app's node_modules and named in Info.plist's UIAppFonts.

import ActivityKit
import SwiftUI
import WidgetKit

@main
struct LiveActivityBundle: WidgetBundle {
  var body: some Widget {
    KetLiveActivity()
  }
}

struct KetLiveActivity: Widget {
  var body: some WidgetConfiguration {
    let configuration = ActivityConfiguration(for: KetActivityAttributes.self) { context in
      Banner(tally: Tally(context))
        .activityBackgroundTint(Ink.card)
        .activitySystemActionForegroundColor(Ink.dim)
    } dynamicIsland: { context in
      let tally = Tally(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Named(tally: tally)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Agents(tally: tally)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Tallies(tally: tally, figure: 24, word: 11, spacing: 24, gap: 3, well: 8)
        }
      } compactLeading: {
        mark(width: 13, height: 15)
      } compactTrailing: {
        Dots(counts: tally.counts)
      } minimal: {
        if let top = tally.counts.first {
          Text(String(top.n)).font(.geist(15, .semibold)).monospacedDigit().foregroundStyle(top.kind.color)
        } else {
          mark(width: 13, height: 15)
        }
      }
    }
    // CarPlay's Dashboard and the Watch show the small family, which iOS 18
    // brought; before it they show nothing.
    if #available(iOS 18.0, *) {
      return configuration.supplementalActivityFamilies([.small])
    } else {
      return configuration
    }
  }
}

/// The design's colours: the app's dark theme, and its state colours.
enum Ink {
  static let card = Color(red: 0x0d / 255, green: 0x0f / 255, blue: 0x12 / 255)
  static let well = Color(red: 0x14 / 255, green: 0x17 / 255, blue: 0x1b / 255)
  static let chip = Color(red: 0x22 / 255, green: 0x26 / 255, blue: 0x2c / 255)
  static let text = Color(red: 0xe7 / 255, green: 0xe9 / 255, blue: 0xec / 255)
  static let dim = Color(red: 0x8b / 255, green: 0x92 / 255, blue: 0x9b / 255)
  static let brand = Color(red: 0x7e / 255, green: 0xe0 / 255, blue: 0x8a / 255)
  static let attention = Color(red: 0x7a / 255, green: 0xa7 / 255, blue: 0xff / 255)
  static let failed = Color(red: 0xef / 255, green: 0x6a / 255, blue: 0x74 / 255)
  static let running = Color(red: 0x4c / 255, green: 0xd0 / 255, blue: 0x8a / 255)
  static let unread = Color(red: 0xff / 255, green: 0x6f / 255, blue: 0xae / 255)
}

extension Font {
  /// Geist at a size that stays as drawn: the Lock Screen gives an activity
  /// a fixed height, which a larger text size would overflow.
  static func geist(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    let face = weight == .semibold ? "Geist-SemiBold" : weight == .medium ? "Geist-Medium" : "Geist-Regular"
    return .custom(face, fixedSize: size)
  }

  static func fira(_ size: CGFloat) -> Font {
    .custom("FiraCode-Regular", fixedSize: size)
  }
}

/// A state a worktree is counted in, in the order they matter.
enum Kind: String {
  case waiting, failed, running, unread

  var color: Color {
    switch self {
    case .waiting: Ink.attention
    case .failed: Ink.failed
    case .running: Ink.running
    case .unread: Ink.unread
    }
  }
}

struct Count: Identifiable {
  let kind: Kind
  let n: Int
  var id: Kind { kind }
}

/// What one Mac's activity shows: the view the app set, else the one the
/// Mac pushed, opened. One that won't open shows the Mac with nothing
/// counted rather than numbers it can't vouch for.
struct Tally {
  let name: String
  let view: KetActivityView

  init(_ context: ActivityViewContext<KetActivityAttributes>) {
    name = desktopName(context.attributes.host) ?? "Your Mac"
    view = context.state.view ?? open(context.state.sealed)
      ?? KetActivityView(v: 1, waiting: 0, failed: 0, running: 0, unread: 0)
  }

  /// Each state with any worktrees in it.
  var counts: [Count] {
    [
      Count(kind: .waiting, n: view.waiting),
      Count(kind: .failed, n: view.failed),
      Count(kind: .running, n: view.running),
      Count(kind: .unread, n: view.unread),
    ].filter { $0.n > 0 }
  }

  var agents: String {
    let n = view.waiting + view.failed + view.running + view.unread
    return n == 1 ? "1 agent" : "\(n) agents"
  }

  /// The well's dot: it names a waiting worktree while there is one, else
  /// one that failed.
  var needsColor: Color { view.waiting > 0 ? Ink.attention : Ink.failed }
}

/// ket's mark: the bar and chevron of the app's `BrandMark`
/// (src/components/icons.tsx), in the same 445 × 505 box.
struct Mark: Shape {
  func path(in rect: CGRect) -> Path {
    let point = { (x: CGFloat, y: CGFloat) in
      CGPoint(x: rect.minX + (x - 290) / 445 * rect.width, y: rect.minY + (y - 260) / 505 * rect.height)
    }
    var path = Path()
    path.addLines([point(302, 272), point(402, 272), point(402, 752), point(302, 752)])
    path.closeSubpath()
    path.addLines([point(438, 272), point(545, 272), point(722, 512), point(545, 752), point(438, 752), point(540, 512)])
    path.closeSubpath()
    return path
  }
}

func mark(width: CGFloat, height: CGFloat) -> some View {
  Mark().fill(Ink.brand).frame(width: width, height: height)
}

/// The Lock Screen's view, and on iOS 18 the small family's too: the one
/// content closure draws both.
struct Banner: View {
  let tally: Tally

  var body: some View {
    if #available(iOS 18.0, *) {
      Family(tally: tally)
    } else {
      Medium(tally: tally)
    }
  }
}

@available(iOS 18.0, *)
private struct Family: View {
  @Environment(\.activityFamily) private var family
  let tally: Tally

  var body: some View {
    switch family {
    case .small: Small(tally: tally)
    default: Medium(tally: tally)
    }
  }
}

/// The Lock Screen.
private struct Medium: View {
  let tally: Tally

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 7) {
        Named(tally: tally)
        Spacer(minLength: 8)
        Agents(tally: tally)
      }
      .frame(height: 18)
      Tallies(tally: tally, figure: 30, word: 12, spacing: 26, gap: 4, well: 9)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
  }
}

/// CarPlay's Dashboard and the Watch: the state that matters most, big,
/// and the rest in a line under it.
private struct Small: View {
  let tally: Tally

  var body: some View {
    let counts = tally.counts
    let top = counts.first
    let others = counts.dropFirst().map { "\($0.n) \($0.kind.rawValue)" }
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        mark(width: 14, height: 16)
        Text(tally.name).font(.geist(15, .medium)).foregroundStyle(Ink.dim)
      }
      Spacer(minLength: 8)
      VStack(alignment: .leading, spacing: 4) {
        if let top {
          Text(top.kind == .waiting ? "\(top.n) waiting on you" : "\(top.n) \(top.kind.rawValue)")
            .font(.geist(25, .semibold))
            .foregroundStyle(top.kind.color)
        }
        Text(others.isEmpty ? top?.kind == .running ? "Nothing needs you" : "Nothing running" : others.joined(separator: " · "))
          .font(.geist(16))
          .foregroundStyle(Ink.dim)
      }
    }
    .lineLimit(1)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .padding(.horizontal, 18)
    .padding(.vertical, 16)
  }
}

/// The mark and the Mac's name.
private struct Named: View {
  let tally: Tally

  var body: some View {
    HStack(spacing: 7) {
      mark(width: 12, height: 14)
      Text(tally.name).font(.geist(13, .medium)).foregroundStyle(Ink.dim).lineLimit(1)
    }
  }
}

/// "3 agents", once there are any.
private struct Agents: View {
  let tally: Tally

  var body: some View {
    if !tally.counts.isEmpty {
      Text(tally.agents).font(.geist(13)).foregroundStyle(Ink.dim)
    }
  }
}

/// The figures and the well, or a quiet line when nothing is counted.
private struct Tallies: View {
  let tally: Tally
  let figure: CGFloat
  let word: CGFloat
  let spacing: CGFloat
  let gap: CGFloat
  let well: CGFloat

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      let counts = tally.counts
      if counts.isEmpty {
        Text("Nothing running").font(.geist(14)).foregroundStyle(Ink.dim)
      } else {
        HStack(alignment: .top, spacing: spacing) {
          ForEach(counts) { count in
            VStack(alignment: .leading, spacing: gap) {
              Text(String(count.n)).font(.geist(figure, .semibold)).monospacedDigit().foregroundStyle(count.kind.color)
              Text(count.kind.rawValue).font(.geist(word)).foregroundStyle(Ink.dim)
            }
          }
        }
      }
      if let needs = tally.view.needs {
        Well(needs: needs, color: tally.needsColor, padding: well)
      }
    }
  }
}

/// The worktree that needs you, and what it wants: the name holds, the
/// command is what gives way.
private struct Well: View {
  let needs: KetActivityView.Needs
  let color: Color
  let padding: CGFloat

  var body: some View {
    HStack(spacing: 7) {
      Circle().fill(color).frame(width: 7, height: 7)
      Text(needs.worktree).font(.geist(14, .semibold)).foregroundStyle(Ink.text).layoutPriority(2)
      Text(needs.says).font(.geist(14)).foregroundStyle(Ink.dim).layoutPriority(1)
      if let code = needs.code, !code.isEmpty {
        Text(code)
          .font(.fira(13))
          .foregroundStyle(Ink.text)
          .padding(.horizontal, 6)
          .padding(.vertical, 1)
          .background(Ink.chip, in: RoundedRectangle(cornerRadius: 6))
      }
    }
    .lineLimit(1)
    .padding(.horizontal, 12)
    .padding(.vertical, padding)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Ink.well, in: RoundedRectangle(cornerRadius: 12))
  }
}

/// The compact island's trailing side: a dot and a figure for each state.
private struct Dots: View {
  let counts: [Count]

  var body: some View {
    HStack(spacing: 9) {
      ForEach(counts) { count in
        HStack(spacing: 4) {
          Circle().fill(count.kind.color).frame(width: 6, height: 6)
          Text(String(count.n)).font(.geist(14, .semibold)).monospacedDigit().foregroundStyle(count.kind.color)
        }
      }
    }
  }
}
