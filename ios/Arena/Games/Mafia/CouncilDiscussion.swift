import SwiftUI

struct DiscussionDraft {
  var text = ""
  var target = ""
  private var key = ""
  private(set) var requestID = ""
  var message: RoomSpeech { RoomSpeech(text, limit: 260) }
  private var signature: String { target + "\n" + message.line }

  mutating func post(in room: Field) -> [String: Any]? {
    let seat = room["me"].text
    guard room["game"].text == "mafia", room["phase"].text == "finished",
          room["replay_id"].int != 0, !room["match"].text.isEmpty, room["seats"][seat]["human"].flag,
          target.isEmpty || (target != seat && room["seats"][target].exists),
          message.canSend(required: true) else { return nil }
    if key != signature {
      key = signature
      requestID = UUID().uuidString
    }
    return ["action": "discuss", "to": target, "text": message.line, "id": room["id"].text,
            "match": room["match"].text, "request_id": requestID]
  }

  mutating func acknowledge(_ rows: [Field], me: String) {
    guard !requestID.isEmpty, rows.contains(where: {
      $0["seat"].text == me && $0["request_id"].text == requestID
    }) else { return }
    if signature == key { text = "" }
    requestID = ""
    key = ""
  }
}

struct DiscussionEntry: View {
  let row: Field
  let name: (String) -> String
  var body: some View {
    let targets = row["to"].text.isEmpty ? row["responders"].strings : [row["to"].text]
    VStack(alignment: .leading, spacing: 5) {
      HStack {
        Text(name(row["seat"].text)).bold().foregroundStyle(Color.ice)
        if !targets.isEmpty {
          Image(systemName: "arrow.right").foregroundStyle(Color.dim)
          Text(targets.map(name).joined(separator: CouncilText.separator))
        }
      }.font(.footnote)
      if row["error"].flag || !row["error"].text.isEmpty {
        Text(tr("未能回复，未扣次数", "No response. No reply used.")).foregroundStyle(.orange)
      } else {
        ArenaOriginalText(row["text"].text).lineSpacing(3)
      }
    }.font(.body).frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct CouncilDiscussion: View {
  let room: Field
  let request: RoomRequest
  @Binding var draft: DiscussionDraft
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var data = Field()
  @State private var sending = false
  @State private var picking = false
  @State private var revision = 0
  @State private var failure = ""
  @State private var offline = ""
  @FocusState private var typing: Bool
  private var seats: Field { room["seats"] }
  private var me: String { room["me"].text }
  private var pending: [String] {
    if data["pending_seats"].exists { return data["pending_seats"].strings }
    return data["pending"].text.isEmpty ? [] : [data["pending"].text]
  }
  private func name(_ seat: String) -> String { CouncilText.roomNames(seats)[seat] ?? seat }
  private var canSend: Bool {
    data.exists && !sending && pending.isEmpty && data["messages"].rows.count < 120
      && draft.message.canSend(required: true)
      && (draft.target.isEmpty || seats[draft.target]["human"].flag || data["remaining"].int > 0)
  }

  private func refresh(post: Bool = false) async {
    guard !sending else { return }
    var payload: [String: Any] = ["action": "discussion", "id": room["id"].text, "match": room["match"].text]
    if post {
      guard canSend, let body = draft.post(in: room) else { return }
      payload = body
      sending = true
      failure = ""
    }
    revision += 1
    let version = revision
    defer { if post { sending = false } }
    do {
      let response = try await request(payload)
      guard !Task.isCancelled, version == revision else { return }
      data = response
      offline = ""
      draft.acknowledge(response["messages"].rows, me: me)
      if draft.requestID.isEmpty { failure = "" }
    } catch {
      guard !Task.isCancelled, version == revision else { return }
      if post { failure = error.localizedDescription }
      else { offline = error.localizedDescription }
    }
  }

  var body: some View {
    let faces = RoomFaces(seats)
    let rows = data["messages"].rows
    NavigationStack {
      VStack(spacing: 8) {
        Text(tr("同桌可见，随私人回放保存", "Visible to the table and saved with the private replay"))
          .font(.caption).foregroundStyle(Color.dim)
        ScrollViewReader { proxy in
          ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
              ForEach(rows.indices, id: \.self) { i in
                let seat = rows[i]["seat"].text
                HStack(alignment: .top, spacing: 9) {
                  faces.face(seat, size: 36)
                  DiscussionEntry(row: rows[i], name: name)
                }.id(i)
              }
            }.padding()
          }.scrollDismissesKeyboard(.interactively)
            .overlay {
              if rows.isEmpty && data.exists {
                Text(tr("还没有讨论", "No messages yet")).foregroundStyle(Color.dim)
              } else if !data.exists && offline.isEmpty { ProgressView() }
            }
            .onChange(of: rows.count) { _, count in
              if count > 0 { proxy.scrollTo(count - 1, anchor: .bottom) }
            }
        }
        Divider()
        if !failure.isEmpty || !offline.isEmpty {
          Text(failure.isEmpty ? offline : failure).font(.caption).foregroundStyle(.orange)
        }
        if !pending.isEmpty {
          Text(pending.map(name).joined(separator: CouncilText.separator) + tr(" 正在回复", " replying…"))
            .font(.caption).foregroundStyle(Color.ice)
        }
        HStack {
          Button {
            typing = false
            picking = true
          } label: {
            HStack(spacing: 6) {
              if !draft.target.isEmpty { faces.face(draft.target, size: 24) }
              Text(draft.target.isEmpty ? tr("智能接话", "Auto reply") : "@" + name(draft.target)).lineLimit(1)
              Image(systemName: "chevron.down")
            }.frame(minHeight: 44)
          }.disabled(sending).accessibilityIdentifier("discussion-target")
          Spacer()
          if data.exists {
            Text(tr("AI 回复剩余 \(data["remaining"].int) 次", "\(data["remaining"].int) AI replies left"))
              .font(.caption).foregroundStyle(Color.dim)
          }
        }.font(.subheadline.bold()).frame(minHeight: 44)
        HStack(alignment: .bottom) {
          TextField(tr("聊聊这局，或点名追问", "Discuss this match"), text: $draft.text, axis: .vertical)
            .focused($typing).lineLimit(1...4).padding(12).plate(12).disabled(sending)
            .accessibilityIdentifier("discussion-text")
          Button {
            typing = false
            Task { await refresh(post: true) }
          } label: {
            Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)).frame(width: 44, height: 44)
          }.disabled(!canSend).accessibilityLabel(tr("发送", "Send")).accessibilityIdentifier("discussion-post")
        }
        if draft.message.count > 220 { RoomSpeechCounter(message: draft.message) }
      }.padding(.horizontal, 14).padding(.bottom, 8)
        .background(Color.ink.ignoresSafeArea())
        .navigationTitle(tr("赛后讨论", "Discussion")).navigationBarTitleDisplayMode(.inline)
        .toolbar { Button(tr("完成", "Done")) { dismiss() }.disabled(sending) }
        .sheet(isPresented: $picking) {
          NavigationStack {
            List([""] + seats.keys.filter { $0 != me }, id: \.self) { seat in
              let title = seat.isEmpty ? tr("智能接话", "Auto reply") : name(seat)
              Button {
                draft.target = seat
                picking = false
              } label: {
                HStack(spacing: 10) {
                  if seat.isEmpty { Image(systemName: "bubble.left.and.bubble.right").frame(width: 32) }
                  else { faces.face(seat, size: 32) }
                  Text(title).foregroundStyle(.white)
                  Spacer()
                  if draft.target == seat { Image(systemName: "checkmark") }
                }.frame(minHeight: 44).contentShape(Rectangle())
              }.accessibilityLabel(title)
            }
            .arenaForm()
            .navigationTitle(tr("提问对象", "Recipient")).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(tr("取消", "Cancel")) { picking = false } }
          }.presentationDetents([.medium, .large])
        }
        .task(id: phase) {
          guard phase == .active else { return }
          while !Task.isCancelled {
            await refresh()
            do { try await Task.sleep(for: .seconds(pending.isEmpty ? 4 : 2)) } catch { break }
          }
        }
    }.interactiveDismissDisabled(sending).preferredColorScheme(.dark).tint(.ice)
  }
}
