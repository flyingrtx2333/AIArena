import SwiftUI

extension MemberError {
  var lostRoomAccess: Bool {
    statusCode == 403 && ["room_unavailable", "seat_required", "session_required"].contains(code)
  }
}

struct RoomRemoval: Identifiable {
  let id: String
  let seat: String
  let name: String
  let position: String
  let ticket: String

  init?(room: Field, seat: String) {
    let player = room["seats"][seat]
    guard RoomGovernance(room: room).canManage, !room["id"].text.isEmpty,
      seat != room["me"].text, player["human"].flag, !player["reserved"].flag, !player["host"].flag
    else { return nil }
    id = room["id"].text
    ticket = room["ticket"].text
    name = player["name"].text
    position = player["position"].text
    self.seat = seat
  }

  func confirmed(in room: Field) -> [String: Any]? {
    guard let latest = Self(room: room, seat: seat), latest.id == id,
      latest.ticket == ticket, latest.name == name else { return nil }
    return ["seat": seat, "ticket": ticket, "id": id]
  }
}

struct RoomGovernance {
  let room: Field
  var canLeave: Bool {
    room["phase"].text == "lobby" && !room["owner"].flag && !room["me"].text.isEmpty
  }
  var canManage: Bool {
    room["phase"].text == "lobby" && room["owner"].flag && !room["ticket"].text.isEmpty
  }
  static func allowsGuests(_ game: String) -> Bool {
    Game(rawValue: game)?.isPlayerGame == true
  }
  var canInviteByCode: Bool {
    canManage && Self.allowsGuests(room["game"].text) && !room["code"].text.isEmpty
  }
  func action(for seat: String) -> String? {
    let player = room["seats"][seat]
    guard canManage, player.exists, seat != room["me"].text, !player["host"].flag else { return nil }
    // A station-only game cannot admit an invited player.
    guard Self.allowsGuests(room["game"].text) else { return nil }
    if player["reserved"].flag { return player["byCode"].flag ? "reserve" : "cancel_invite" }
    return player["human"].flag ? "transfer" : "reserve"
  }

  func invite(for seat: String) -> URL? {
    let token = room["invites"][seat].text
    guard action(for: seat) == "cancel_invite", !token.isEmpty,
      token.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0)
        || (48...57).contains($0) || $0 == 45 || $0 == 95 }),
      !room["id"].text.isEmpty, let game = Game(rawValue: room["game"].text)
    else { return nil }
    var link = URLComponents(url: Hub.origin, resolvingAgainstBaseURL: false)
    link?.path = game.path
    link?.queryItems = [URLQueryItem(name: "room", value: room["id"].text)]
    link?.fragment = "invite=" + token
    return link?.url
  }

  func command(for seat: String, ticket: String) -> (String, [String: Any])? {
    guard room["ticket"].text == ticket, let action = action(for: seat) else { return nil }
    var body: [String: Any] = ["seat": seat, "ticket": ticket]
    if action == "reserve" { body["byCode"] = false }
    return (action, body)
  }
}

struct RoomSeatControls: View {
  let room: Field
  let seat: String
  let busy: Bool
  let send: (String, [String: Any]) -> Void
  @State private var confirm = false
  @State private var ticket = ""
  @State private var copied = false

  var body: some View {
    let controls = RoomGovernance(room: room)
    if let action = controls.action(for: seat) {
      let transfer = action == "transfer"
      let cancel = action == "cancel_invite"
      let player = room["seats"][seat]
      let title = transfer ? tr("转让房主", "Transfer host")
        : cancel ? tr("取消邀请", "Revoke") : tr("专属邀请", "Invite by link")
      VStack(alignment: .leading, spacing: 4) {
        if let link = controls.invite(for: seat) {
          HStack(spacing: 16) {
            ShareLink(item: link.absoluteString) {
              Label(tr("分享链接", "Share link"), systemImage: "square.and.arrow.up")
            }.accessibilityIdentifier("share-seat-" + seat)
            Button {
              UIPasteboard.general.setItems([["public.utf8-plain-text": link.absoluteString]],
                options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(600)])
              copied = true
            } label: {
              Label(copied ? tr("已复制", "Copied") : tr("复制", "Copy"), systemImage: "doc.on.doc")
            }.task(id: copied) {
              guard copied else { return }
              try? await Task.sleep(for: .seconds(2))
              copied = false
            }
          }.frame(minHeight: 40)
        }
        Button(role: transfer || cancel ? .destructive : nil) {
          ticket = room["ticket"].text
          confirm = true
        } label: {
          Label(title, systemImage: transfer ? "crown" : cancel ? "xmark.circle" : "link")
            .frame(minHeight: 40)
        }.accessibilityIdentifier(action + "-seat-" + seat)
          .confirmationDialog(title + " · " + gameText(player["position"].text),
                              isPresented: $confirm, titleVisibility: .visible) {
            Button(title, role: transfer || cancel ? .destructive : nil) {
              guard !busy, let (key, payload) = controls.command(for: seat, ticket: ticket) else { return }
              send(key, payload)
            }
          } message: {
            if transfer {
              Text(tr("交给 \(player["name"].text) 管理房间？计费归属不变，模型选择可能重置。",
                      "Give \(player["name"].text) control? Billing stays unchanged. Model choices may reset."))
            } else if cancel {
              Text(tr("原链接将立即失效。", "The link will stop working immediately."))
            } else {
              Text(tr("该座位将只允许持有链接的人加入。", "Only someone with this link can take this seat."))
            }
          }
      }.buttonStyle(.borderless).font(.subheadline).disabled(busy)
        .onChange(of: room["ticket"].text) { confirm = false }
    }
  }
}
