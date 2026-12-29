import SwiftUI

struct RoomFaces {
  // Keep seat order aligned with public/shared/model-names.json and reserve
  // player-selected faces before assigning local stand-ins.
  static let local = [
    "deepseek", "claude", "qwen", "hunyuan", "gemini", "openai",
    "kimi", "zhipu", "doubao", "grok", "minimax", "nvidia",
  ]
  private let seats: Field
  private(set) var portraits = [String: String]()

  init(_ seats: Field) {
    self.seats = seats
    let keys = seats.keys
    for key in keys {
      let p = seats[key]
      if p["human"].flag {
        if !p["avatar"].text.isEmpty { portraits[key] = p["avatar"].text }
      } else if p["avatar"].text == "unassigned" {
        portraits[key] = "unassigned"
      } else if let brand = Cast.brand(p["avatar"].text) ?? Cast.brand(p["model"].text) {
        portraits[key] = brand
      }
    }
    var taken = Set(portraits.values)
    // A missing photo in an archive needs a stage portrait. Yi only has a logo.
    let guests = ["baichuan", "stepfun", "cohere", "mistral", "meta"]
    let pool = guests + Self.local
    for (i, key) in keys.enumerated() where portraits[key] == nil && !seats[key]["reserved"].flag {
      let choices = seats[key]["human"].flag ? guests : Self.local
      let preferred = choices.indices.contains(i) ? choices[i] : ""
      if let art = !preferred.isEmpty && !taken.contains(preferred)
        ? preferred : pool.first(where: { !taken.contains($0) })
      {
        portraits[key] = art
        taken.insert(art)
      }
    }
  }

  @ViewBuilder func face(_ key: String, size: CGFloat = 28) -> some View {
    let player = seats[key]
    if player["human"].flag && !player["reserved"].flag {
      PlayerFace(avatar: player["avatar"].text, size: size, initials: player["name"].text)
        .accessibilityHidden(true)
    } else if !player["human"].flag, Cast.brand(player["model"].text) != nil {
      ParticipantFace(model: portraits[key] ?? player["model"].text, size: size)
    } else if let art = portraits[key] {
      PlayerFace(avatar: art, size: size).accessibilityHidden(true)
    } else {
      Image(systemName: "person.badge.plus").foregroundStyle(Color.dim)
        .frame(width: size, height: size).background(Color.ice.opacity(0.1), in: Circle())
        .accessibilityHidden(true)
    }
  }
}

struct RoomSeatLabel<Content: View>: View {
  let editable: Bool
  let pick: () -> Void
  @ViewBuilder let content: () -> Content

  var body: some View {
    if editable {
      Button(action: pick, label: content).buttonStyle(.plain)
    } else {
      content().accessibilityElement(children: .combine)
    }
  }
}
