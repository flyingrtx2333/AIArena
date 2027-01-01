import SwiftUI

/// Only display identifiers cross between live screens. No player, match or board data.
struct FlagEngines: Equatable, Sendable {
  let decision: String?
  let layout: String?

  static func version(_ raw: String) -> String? {
    guard raw.utf8.count <= 32 else { return nil }
    let value = raw.trimmingCharacters(in: .whitespaces)
    guard let prefix = ["军长", "軍長", "General"].first(where: { value.hasPrefix($0) }) else {
      return nil
    }
    let number = value.dropFirst(prefix.count).trimmingCharacters(in: .whitespaces)
    return number.range(of: #"\A[0-9]{1,3}(?:\.[0-9]{1,3}){1,2}\z"#, options: .regularExpression) == nil
      ? nil : number
  }

  init(_ data: Field = Field()) {
    decision = Self.version(data["decisionEngine"].text)
    let layouts = data["layoutEngines"]
    let names = Set(layouts.keys.map { layouts[$0].text })
    let name = names.count > 1 ? "" : (names.first ?? data["layoutEngine"].text)
    layout = name.range(of: #"\AX[0-9]{1,3}(?:\.[0-9]{1,3})?\z"#, options: .regularExpression) == nil
      ? nil : name
  }

  func title(room: Bool, server: FlagEngines) -> String {
    let policy = (decision ?? server.decision).map { tr("军长 " + $0, "General " + $0) } ?? "AI"
    guard room else { return policy }
    let formation = (layout ?? server.layout).map { tr($0 + " 布阵 · ", $0 + " deploys · ") } ?? ""
    return formation + policy + tr(" 走棋 · 角色聊天", " plays · Characters chat")
  }
}

// A visible lobby can outlive a deployment. Stop polling in the background and
// once a practice frame identifies the actual policy that played.
struct FlagEngineLabel: View {
  let engines: FlagEngines
  let room: Bool
  @Environment(\.scenePhase) private var scene
  @State private var server = FlagEngines()

  var body: some View {
    let refresh = scene == .active && engines.decision == nil
    Text(engines.title(room: room, server: server))
      .accessibilityIdentifier(room ? "junqi-room-policy" : "junqi-practice-policy")
      .task(id: refresh) {
        while refresh && !Task.isCancelled {
          let current = await MatchService.shared.junqiEngines()
          guard !Task.isCancelled else { return }
          server = current
          try? await Task.sleep(for: .seconds(90))
        }
      }
  }
}
