import SwiftUI

struct CouncilLineup: Equatable {
  static let roles = ["seer", "witch", "hunter", "fool"]
  let size: Int
  var wolves: Int
  var specials: [String]
  var villagers: Int { size - wolves - specials.count }
  var valid: Bool {
    [6, 8, 12].contains(size) && wolves > 0 && wolves < size / 2 && villagers >= 1
      && !specials.isEmpty && Set(specials).count == specials.count
      && specials.allSatisfy(Self.roles.contains)
  }
  var payload: [String: Any] {
    ["wolves": wolves, "villagers": villagers, "specials": Self.roles.filter(specials.contains)]
  }

  init(room: Field) {
    size = room["seats"].keys.count
    wolves = room["lineup"]["wolves"].int
    specials = room["lineup"]["specials"].strings
  }

  mutating func reset() {
    wolves = size == 12 ? 4 : 2
    specials = Array(Self.roles.prefix(size == 12 ? 4 : size == 8 ? 3 : 2))
  }

  mutating func toggle(_ role: String) {
    guard Self.roles.contains(role) else { return }
    if specials.contains(role) {
      if specials.count > 1 { specials.removeAll { $0 == role } }
    } else if villagers > 1 { specials.append(role) }
  }
}

struct CouncilLineupButton: View {
  let room: Field
  let busy: Bool
  let send: (String, [String: Any]) -> Void
  @State private var showing = false
  @State private var ticket = ""
  @State private var deck: CouncilLineup?

  var body: some View {
    if RoomGovernance(room: room).canManage {
      Button {
        deck = CouncilLineup(room: room)
        ticket = room["ticket"].text
        showing = true
      } label: {
        Label(tr("调整阵容", "Edit roles"), systemImage: "slider.horizontal.3")
          .font(.subheadline.bold()).frame(minHeight: 44)
      }.disabled(busy).accessibilityIdentifier("edit-lineup")
        .sheet(isPresented: $showing) {
          if let draft = Binding($deck) {
            NavigationStack {
              editor(draft).arenaForm()
                .navigationTitle(tr("调整阵容", "Edit roles")).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                  ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消", "Cancel")) { showing = false }
                  }
                  ToolbarItem(placement: .confirmationAction) {
                    Button(tr("确定", "Apply")) {
                      guard ticket == room["ticket"].text, draft.wrappedValue.valid, !busy else { return }
                      send("lineup", ["ticket": ticket, "lineup": draft.wrappedValue.payload])
                      showing = false
                    }.disabled(busy || ticket != room["ticket"].text || !draft.wrappedValue.valid
                      || draft.wrappedValue == CouncilLineup(room: room))
                      .accessibilityIdentifier("apply-lineup")
                  }
                }
            }.preferredColorScheme(.dark)
          }
        }
    }
  }

  private func editor(_ binding: Binding<CouncilLineup>) -> some View {
    let value = binding.wrappedValue
    let seats = room["seats"]
    return Form {
      if ticket != room["ticket"].text {
        Text(tr("座位已变化，请重新打开阵容。", "Seats changed. Reopen the editor.")).foregroundStyle(.orange)
      }
      Section(tr("\(value.size) 人局", "\(value.size) players")) {
        Stepper(tr("狼人  \(value.wolves)", "Wolves  \(value.wolves)"), value: binding.wolves,
                in: 1...max(1, min(value.size / 2 - 1, value.size - value.specials.count - 1)))
        Stepper(tr("村民  \(value.villagers)", "Villagers  \(value.villagers)"),
          onIncrement: value.specials.count > 1 ? { binding.wrappedValue.specials.removeLast() } : nil,
          onDecrement: value.villagers > 1 && value.specials.count < CouncilLineup.roles.count ? {
            if let role = CouncilLineup.roles.first(where: { !value.specials.contains($0) }) {
              binding.wrappedValue.toggle(role)
            }
          } : nil)
      }
      Section(tr("神职  \(value.specials.count)", "Special roles  \(value.specials.count)")) {
        ForEach(CouncilLineup.roles, id: \.self) { role in
          let selected = value.specials.contains(role)
          Toggle(gameText(CouncilRoom.specialNames[role] ?? role),
            isOn: Binding(get: { selected }, set: { _ in binding.wrappedValue.toggle(role) }))
            .disabled(selected ? value.specials.count == 1 : value.villagers == 1)
            .accessibilityIdentifier("lineup-" + role)
        }
      }
      Section {
        Button(tr("恢复默认", "Restore defaults")) { binding.wrappedValue.reset() }
      } footer: {
        if seats.keys.contains(where: { !seats[$0]["host"].flag && seats[$0]["ready"].flag }) {
          Text(tr("调整后，其他玩家需要重新准备。", "Other players must ready up again after a change."))
        }
      }
    }
  }
}
