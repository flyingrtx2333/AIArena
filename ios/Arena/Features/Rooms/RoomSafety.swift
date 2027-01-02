import SwiftUI

func roomSafetyMessage(_ message: String) -> String {
  switch message {
  case "请所有玩家先确认第三方 AI 授权。若看不到入口，请更新客户端。":
    tr(message, "All players must allow third-party AI access. Update the app if this option is missing.")
  case "AI 服务已变化，请重新查看授权内容": tr(message, "AI services changed. Review access again.")
  case "内容含辱骂、骚扰或推广信息，请修改后重试":
    tr(message, "Remove abusive language, harassment or promotional content and try again.")
  case "当前已被禁言，请稍后再试": tr(message, "You are temporarily muted. Try again later.")
  case "该举报已处理，请刷新": tr(message, "This report was already reviewed. Refresh the list.")
  case "请选择举报原因，补充说明限 240 字": tr(message, "Select a reason and use up to 240 characters.")
  case "请选择其他真人玩家": tr(message, "Select another human player.")
  case "请补充举报说明": tr(message, "Describe the issue.")
  case "举报过于频繁，请稍后再试": tr(message, "Too many reports. Try again later.")
  case "无法加入该房间": tr(message, "Unable to join this room.")
  case "座位已变化，请重新选择": tr(message, "Seats changed. Select a player again.")
  default: message
  }
}

enum RoomReportReason: String, CaseIterable {
  case abuse, sexual, spam, privacy, other
  var label: String {
    switch self {
    case .abuse: tr("辱骂或骚扰", "Abuse or harassment")
    case .sexual: tr("色情低俗", "Sexual content")
    case .spam: tr("广告或诈骗", "Spam or scams")
    case .privacy: tr("泄露隐私", "Sharing private information")
    case .other: tr("其他", "Other")
    }
  }
}

struct RoomSafetyTarget: Identifiable {
  let id: String
  let roomID: String
  let seat: String
  let name: String
  let blocked: Bool
  let guest: Bool

  init?(room: Field, seat: String) {
    let info = room["safety"][seat]
    let player = room["seats"][seat]
    guard seat != room["me"].text, player["human"].flag, !player["reserved"].flag,
          !room["id"].text.isEmpty, !info["key"].text.isEmpty else { return nil }
    id = info["key"].text
    roomID = room["id"].text
    self.seat = seat
    name = info["blocked"].flag ? gameText(player["position"].text) : player["name"].text
    blocked = info["blocked"].flag
    guest = info["guest"].flag
  }

  func payload(_ action: String) -> [String: Any] {
    ["action": action, "id": roomID, "seat": seat, "key": id]
  }
}

struct RoomSafetyControls: View {
  let target: RoomSafetyTarget
  let request: RoomRequest
  let refresh: () -> Void
  @State private var sending = false
  @State private var confirm = false
  @State private var reason = RoomReportReason.abuse
  @State private var note = ""
  @State private var reported = false
  @State private var problem = ""
  @State private var reporting = false

  private func submit(_ action: String) async {
    guard !sending else { return }
    sending = true
    problem = ""
    defer { sending = false }
    var payload = target.payload(action)
    let report = action == "report"
    if report {
      payload["reason"] = reason.rawValue
      payload["note"] = RoomSpeech(note, limit: 240).line
    } else {
      payload["blocked"] = !target.blocked
    }
    do {
      let result = try await request(payload)
      if report && result["reported"].flag {
        note = ""
        reported = true
        reporting = false
      } else if !report && result["blocked"].exists && result["blocked"].flag != target.blocked {
        refresh()
      } else {
        problem = tr("操作未完成，请重试", "Could not save. Try again.")
      }
    } catch { problem = error.localizedDescription }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 20) {
        Button {
          problem = ""
          confirm = true
        } label: {
          Label(target.blocked ? tr("取消屏蔽", "Unblock") : tr("屏蔽", "Block"),
                systemImage: target.blocked ? "speaker.wave.2" : "speaker.slash")
            .frame(minHeight: 44)
        }.accessibilityIdentifier("room-block-" + target.seat)
        Button {
          problem = ""
          reporting = true
        } label: {
          Label(reported ? tr("已举报", "Reported") : tr("举报", "Report"), systemImage: "flag")
            .frame(minHeight: 44)
        }.disabled(reported).accessibilityIdentifier("room-report-" + target.seat)
      }.buttonStyle(.borderless).font(.subheadline).disabled(sending)
      if !reporting && !problem.isEmpty { Text(problem).foregroundStyle(.orange) }
    }
    .confirmationDialog(
      target.blocked ? tr("取消屏蔽「\(target.name)」？", "Unblock \(target.name)?")
        : tr("屏蔽「\(target.name)」？", "Block \(target.name)?"),
      isPresented: $confirm, titleVisibility: .visible
    ) {
      Button(target.blocked ? tr("取消屏蔽", "Unblock") : tr("屏蔽", "Block"), role: .destructive) {
        Task { await submit("block") }
      }
    } message: {
      if !target.blocked {
        Text(target.guest
          ? tr("隐藏对方在这个房间的发言，当前对局继续。", "Hide their messages in this room. The match continues.")
          : tr("隐藏对方的发言，阻止双方账号新加入同一房间。当前对局继续。",
               "Hide their messages and prevent either account from joining the other's room. The match continues."))
      }
    }
    .sheet(isPresented: $reporting) {
      NavigationStack {
        Form {
          Section(target.name) {
            Picker(tr("举报原因", "Reason"), selection: $reason) {
              ForEach(RoomReportReason.allCases, id: \.self) { Text($0.label).tag($0) }
            }.pickerStyle(.inline)
          }
          Section {
            TextField(tr("描述问题或粘贴相关发言", "Describe the issue or quote a message"),
                      text: $note, axis: .vertical).lineLimit(2...5)
              .accessibilityIdentifier("room-report-note")
            RoomSpeechCounter(message: RoomSpeech(note, limit: 240))
          } footer: {
            Text(tr("仅向站长提交举报信息。请勿填写个人敏感信息。",
                    "Only the site owner receives the report. Leave out sensitive personal details."))
          }
          if !problem.isEmpty { Text(problem).foregroundStyle(.orange) }
        }
        .arenaForm()
        .navigationTitle(tr("举报玩家", "Report player")).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(tr("取消", "Cancel")) { reporting = false }.disabled(sending)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(tr("提交", "Submit")) { Task { await submit("report") } }
              .disabled(sending || !RoomSpeech(note, limit: 240).canSend(required: reason == .other))
              .accessibilityIdentifier("room-report-submit")
          }
        }
      }.interactiveDismissDisabled(sending)
    }
  }
}

struct RoomSafetyList: View {
  let account: PlayerAccount
  let reports: Bool
  @State private var rows: [Field] = []
  @State private var busy = false
  @State private var error = ""
  @State private var pending = Field()
  @State private var confirm = false

  private func load(_ payload: [String: Any] = [:]) async {
    guard !busy else { return }
    let ref = account.ref
    error = ""
    busy = true
    defer { busy = false }
    do {
      let response = try await account.post("rooms", payload.isEmpty
        ? ["action": reports ? "reports" : "blocks"] : payload)
      guard ref == account.ref else { return }
      rows = response[reports ? "reports" : "blocks"].rows
    } catch let failure { error = failure.localizedDescription }
  }

  var body: some View {
    List {
      if !error.isEmpty { Text(error).foregroundStyle(.orange) }
      else if rows.isEmpty && !busy {
        Text(reports ? tr("暂无待处理举报", "No pending reports") : tr("没有已屏蔽的玩家", "No blocked players"))
      }
      ForEach(rows.indices, id: \.self) { i in
        let row = rows[i]
        VStack(alignment: .leading, spacing: 8) {
          HStack(spacing: 12) {
            PlayerFace(avatar: row["avatar"].text, size: 40, initials: row["name"].text)
              .accessibilityHidden(true)
            Text(row["name"].text).font(.headline)
          }
          if reports {
            HStack {
              Text((Game(rawValue: row["game"].text)?.title ?? row["game"].text) + " · " + row["seat"].text)
              Text(Date(timeIntervalSince1970: row["created"].double), format: .dateTime.month().day().hour().minute())
            }.font(.caption).foregroundStyle(.secondary)
            Text(RoomReportReason(rawValue: row["reason"].text)?.label ?? row["reason"].text)
            if !row["note"].text.isEmpty { Text(row["note"].text) }
          }
          HStack {
            if reports {
              Button(tr("驳回", "Dismiss")) {
                Task { await load(["action": "review_report", "report": row["id"].int, "decision": "dismiss"]) }
              }
            }
            Button(reports ? tr("禁言 24 小时", "Mute for 24 hours") : tr("取消屏蔽", "Unblock"), role: .destructive) {
              pending = row
              confirm = true
            }
          }.buttonStyle(.bordered).controlSize(.large).disabled(busy)
        }.padding(.vertical, 6).listRowBackground(Color.panel)
      }
    }.arenaForm()
      .navigationTitle(reports ? tr("玩家举报", "Player reports") : tr("已屏蔽玩家", "Blocked players"))
      .navigationBarTitleDisplayMode(.inline)
      .overlay { if busy { ProgressView() } }
      .task(id: account.ref) { rows = []; await load() }
      .refreshable { await load() }
      .confirmationDialog(pending["name"].text, isPresented: $confirm, titleVisibility: .visible) {
        Button(reports ? tr("禁言 24 小时", "Mute for 24 hours") : tr("取消屏蔽", "Unblock"), role: .destructive) {
          let row = pending
          Task {
            if reports { await load(["action": "review_report", "report": row["id"].int, "decision": "mute"]) }
            else { await load(["action": "unblock", "token": row["token"].text]) }
          }
        }
      }
  }
}
