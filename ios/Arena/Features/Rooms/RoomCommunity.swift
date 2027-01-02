import SwiftUI

typealias RoomRequest = @MainActor ([String: Any]) async throws -> Field

struct RoomRematch {
  let room: Field
  var host: Bool { room["owner"].flag }
  var guests: [String] {
    room["seats"].keys.filter {
      let player = room["seats"][$0]
      return player["human"].flag && !player["host"].flag && !player["reserved"].flag
        && (!host || $0 != room["me"].text)
    }
  }
  var ready: [String] { guests.filter { room["again"].strings.contains($0) } }
  var accepted: Bool { ready.contains(room["me"].text) }
  var arguments: [String: Any]? {
    let seat = room["me"].text
    guard room["phase"].text == "finished", !room["match"].text.isEmpty,
      room["seats"][seat]["human"].flag else { return nil }
    if host {
      guard RoomStartPermission(room) == .ready, ready.count == guests.count, !room["closeVersion"].text.isEmpty else { return nil }
      return ["closeVersion": room["closeVersion"].text]
    }
    guard guests.contains(seat) else { return nil }
    return ["match": room["match"].text, "ready": !accepted]
  }
}

struct RoomRematchButton: View {
  let room: Field
  let busy: Bool
  let siteOwner: Bool
  let send: (String, [String: Any]) -> Void
  @State private var confirm = false
  @State private var version = ""

  var body: some View {
    let again = RoomRematch(room: room)
    let count = "\(again.ready.count)/\(again.guests.count)"
    let title = again.host && again.ready.count < again.guests.count
      ? tr("等待准备", "Waiting") : again.accepted ? tr("取消准备", "Unready") : tr("再来一局", "Play again")
    return HStack(spacing: 6) {
      if !again.guests.isEmpty { Text(count).monospacedDigit().foregroundStyle(Color.dim) }
      Button(title) {
        guard let args = again.arguments else { return }
        if again.host {
          version = room["closeVersion"].text
          confirm = true
        } else { send("again", args) }
      }.buttonStyle(.borderedProminent).tint(Color.sand)
        .foregroundStyle(busy || again.arguments == nil ? Color.white : .black)
        .disabled(busy || again.arguments == nil).accessibilityIdentifier("room-again")
    }.font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.8)
      .confirmationDialog(tr("按本局阵容再来一局？", "Play again with this lineup?"),
                          isPresented: $confirm, titleVisibility: .visible) {
        Button(tr("确认再战", "Confirm")) {
          guard !busy, again.host, room["closeVersion"].text == version, let args = again.arguments else { return }
          send("rematch", args)
        }
      } message: {
        if room["seats"].keys.contains(where: { !room["seats"][$0]["human"].flag }) {
          if siteOwner {
            Text(tr("开局后可能产生模型费用。", "Starting may incur model charges."))
          } else {
            Text(tr("再来一局将按用量消耗赠送或试用积分。", "Another game uses free or trial credits."))
          }
        }
      }
  }
}

private struct RosterKey: EnvironmentKey {
  static let defaultValue: RosterAction? = nil
}
private struct RosterAction {
  let waiting: Int
  let needsConsent: Bool
  let open: () -> Void
}
private extension EnvironmentValues {
  var rosterAction: RosterAction? {
    get { self[RosterKey.self] }
    set { self[RosterKey.self] = newValue }
  }
}

struct RoomPeopleButton: View {
  @Environment(\.rosterAction) private var action
  @Environment(\.reviewAI) private var reviewAI
  var body: some View {
    if let action {
      if action.needsConsent {
        Button { reviewAI?() } label: {
          Image(systemName: "hand.raised.fill").font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Color.sand).frame(width: 32, height: 32)
            .background(Color.sand.opacity(0.12), in: Circle())
        }.buttonStyle(.plain).disabled(reviewAI == nil)
          .accessibilityLabel(tr("查看第三方 AI 授权", "Review third-party AI access"))
          .accessibilityIdentifier("room-ai-review")
      }
      Button(action: action.open) {
        Image(systemName: "person.2.fill").font(.system(size: 14, weight: .semibold))
          .foregroundStyle(action.waiting > 0 ? Color.sand : .ice)
          .frame(width: 32, height: 32).background(.white.opacity(0.08), in: Circle())
          .overlay(alignment: .topTrailing) {
            if action.waiting > 0 {
              Text("\(action.waiting)").font(.caption2.bold()).foregroundStyle(.black)
                .frame(minWidth: 16, minHeight: 16).background(Color.sand, in: Capsule()).offset(x: 4, y: -4)
            }
          }
      }.buttonStyle(.plain).accessibilityLabel(tr("房间成员", "Room members"))
        .accessibilityValue(tr("\(action.waiting) 个观战申请", "\(action.waiting) requests"))
        .accessibilityIdentifier("room-people")
    }
  }
}

struct RoomCommunity<Content: View>: View {
  let room: Field
  let busy: Bool
  let error: String
  let siteOwner: Bool
  let request: RoomRequest
  let send: (String, [String: Any]) -> Void
  @ViewBuilder let content: () -> Content
  @Environment(\.scenePhase) private var phase
  @State private var status = Field()
  @State private var members = false
  @State private var disclosure: RoomAIPrivacy?
  private var privacy: RoomAIPrivacy? { RoomAIPrivacy(room) }
  private func privacyButton(_ info: RoomAIPrivacy) -> some View {
    Button {
      disclosure = info
    } label: {
      Label(info.title, systemImage: "hand.raised.fill")
    }.disabled(busy).accessibilityIdentifier("room-ai-privacy")
  }

  private func privacySheet(_ info: RoomAIPrivacy) -> some View {
    RoomAIPrivacySheet(info: info) {
      guard !busy, privacy?.id == info.id, privacy?.accountScope == info.accountScope, privacy?.allowed == info.allowed else { return }
      send("ai_consent", info.arguments)
    }
  }

  @State private var discuss = false
  @State private var draft = DiscussionDraft()
  @State private var deciding = false
  @State private var generation = 0
  @State private var networkError = ""
  @State private var decisionError = ""
  private var audience: [Field] { room["owner"].flag ? status["audience"].rows : [] }
  private var waiting: Int { audience.filter { !$0["approved"].flag }.count }
  private var replay: Bool { room["game"].text == "mafia" && room["replay_id"].int != 0 }

  // This lightweight endpoint never replaces the participant's room or action ticket.
  private func update(_ decision: String? = nil, key: String = "", away: Bool = false) async {
    guard !deciding || away else { return }
    generation += 1
    let current = generation
    var payload: [String: Any] = ["action": "social", "id": room["id"].text, "away": away]
    if let decision {
      guard room["owner"].flag, !key.isEmpty else { return }
      payload["decision"] = decision
      payload["key"] = key
      deciding = true
      decisionError = ""
    }
    defer { if decision != nil { deciding = false } }
    do {
      let next = try await request(payload)
      guard !Task.isCancelled, current == generation else { return }
      status = next
      networkError = ""
    } catch {
      guard !Task.isCancelled, current == generation else { return }
      if decision == nil { networkError = error.localizedDescription }
      else { decisionError = error.localizedDescription }
    }
  }

  var body: some View {
    content()
      .environment(\.reviewAI, busy ? nil : { disclosure = privacy })
      .environment(\.rosterAction, RosterAction(waiting: waiting, needsConsent: privacy?.allowed == false) { members = true })
      .safeAreaInset(edge: .top, spacing: 0) {
        if room["phase"].text == "finished" && room["game"].text != "junqi" { afterMatch }
      }
      .sheet(item: Binding(
        get: { members ? nil : disclosure }, set: { disclosure = $0 }
      ), content: privacySheet)
      .sheet(isPresented: $members) {
        roster.sheet(item: $disclosure, content: privacySheet)
      }
      .onChange(of: privacy?.id) { _, _ in disclosure = nil }
      .sheet(isPresented: $discuss) {
        if replay && room["phase"].text == "finished" {
          CouncilDiscussion(room: room, request: request, draft: $draft)
        }
      }
      .task(id: phase) {
        guard !room["me"].text.isEmpty else { return }
        if phase != .active {
          await update(away: true)
          return
        }
        while !Task.isCancelled {
          await update()
          do { try await Task.sleep(for: .seconds(5)) } catch { break }
        }
      }
  }

  private var afterMatch: some View {
    return HStack(spacing: 8) {
      if replay {
        Button { discuss = true } label: {
          Label(tr("赛后讨论", "Discuss"), systemImage: "bubble.left.and.bubble.right")
        }.accessibilityIdentifier("room-discuss")
      }
      Spacer(minLength: 0)
      RoomRematchButton(room: room, busy: busy, siteOwner: siteOwner, send: send)
    }.font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.8)
      .padding(.horizontal, 14).frame(minHeight: 46).background(.ultraThinMaterial)
  }

  private var roster: some View {
    let seats = room["seats"]
    let faces = RoomFaces(seats)
    return NavigationStack {
      List {
        if let privacy { privacyButton(privacy) }
        if let usage = RoomUsageSource(room: room) {
          NavigationLink {
            RoomUsage(source: usage, siteOwner: siteOwner, request: request)
          } label: {
            Label(tr("AI 用量", "AI usage"), systemImage: "chart.bar")
          }.accessibilityIdentifier("room-usage")
        }
        if !error.isEmpty { Text(error).foregroundStyle(.orange) }
        if !networkError.isEmpty || !decisionError.isEmpty {
          Text(decisionError.isEmpty ? networkError : decisionError).foregroundStyle(.orange)
        }
        if !audience.isEmpty {
          Section(tr("观战", "Audience")) {
            ForEach(audience.indices, id: \.self) { i in
              let row = audience[i]
              let key = row["key"].text
              let approved = row["approved"].flag
              HStack {
                Text(row["name"].text).lineLimit(1)
                Spacer()
                if !approved {
                  Button { Task { await update("allow", key: key) } } label: {
                    Text(tr("允许", "Allow")).frame(minWidth: 44, minHeight: 44)
                  }
                    .accessibilityIdentifier("watch-allow")
                }
                Button(role: .destructive) {
                  Task { await update("remove", key: key) }
                } label: {
                  Text(approved ? tr("移除", "Remove") : tr("拒绝", "Decline"))
                    .frame(minWidth: 44, minHeight: 44)
                }.accessibilityIdentifier("watch-remove")
              }.buttonStyle(.borderless).disabled(deciding)
            }
          }
        }
        Section(tr("同桌 · \(status["viewers"].int) 人观战", "Players · \(status["viewers"].int) watching")) {
          ForEach(seats.keys, id: \.self) { seat in
            let player = seats[seat]
            VStack(alignment: .leading, spacing: 2) {
              HStack {
                faces.face(seat, size: 32)
                VStack(alignment: .leading, spacing: 2) {
                  Text(player["reserved"].flag ? tr("待加入", "Open") : Cast.roomName(player)).lineLimit(1)
                  Text(gameText(player["position"].text)).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if player["host"].flag {
                  Image(systemName: "crown.fill").foregroundStyle(Color.sand)
                    .accessibilityLabel(tr("房主", "Host"))
                }
                if player["reserved"].flag {
                  Text(player["byCode"].flag ? tr("房号", "Code") : tr("专属", "Link")).font(.caption)
                } else if !player["human"].flag { Text("AI") }
                else {
                  let presence = status["presence"][seat].text
                  Label(presenceName(presence), systemImage: "circle.fill")
                    .font(.caption).foregroundStyle(presence == "online" ? Color.mint : .secondary)
                }
              }
              RoomSeatControls(room: room, seat: seat, busy: busy, send: send).padding(.leading, 40)
              if let target = RoomSafetyTarget(room: room, seat: seat) {
                RoomSafetyControls(target: target, request: request) { send("read", [:]) }
                  .id(target.id).padding(.leading, 40)
              }
            }
          }
        }
      }
      .refreshable { await update() }
      .arenaForm()
      .navigationTitle(tr("房间成员", "Members")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(tr("完成", "Done")) { members = false } }
    }.preferredColorScheme(.dark)
  }

  private func presenceName(_ value: String) -> String {
    switch value {
    case "online": tr("在线", "Online")
    case "away": tr("暂离", "Away")
    case "offline": tr("离线", "Offline")
    default: "—"
    }
  }
}
