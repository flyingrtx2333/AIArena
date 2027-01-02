import SwiftUI

struct RoomFaces {
  // Keep player-selected identities; only fill empty seats from the original cast.
  static let local = Cast.lineup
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
    var taken = Set(portraits.values.map(Cast.artwork))
    for (i, key) in keys.enumerated() where portraits[key] == nil && !seats[key]["reserved"].flag {
      let preferred = Self.local[i % Self.local.count]
      if let art = !taken.contains(preferred)
        ? preferred : Self.local.first(where: { !taken.contains($0) })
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
