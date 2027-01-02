import SwiftUI

struct RoomUsageSource {
  private let target: [String: Any]

  init?(room: Field) {
    guard room["game"].text == Game.junqi.id, !room["id"].text.isEmpty,
      !room["match"].text.isEmpty, room["seats"][room["me"].text]["human"].flag,
      ["playing", "finished"].contains(room["phase"].text) else { return nil }
    target = ["action": "junqi_usage", "id": room["id"].text, "match": room["match"].text]
  }

  init?(game: Game, replay: Int) {
    guard game == .junqi, replay < 0, replay != Int.min else { return nil }
    target = ["action": "junqi_usage", "replay": replay]
  }

  var summary: [String: Any] { target }
  func detail(_ seq: Int, siteOwner: Bool, response: Field) -> [String: Any]? {
    guard siteOwner, response["details"].flag, seq > 0,
      response["calls"].rows.contains(where: { $0["seq"].int == seq }) else { return nil }
    return target.merging(["seq": seq]) { _, new in new }
  }
}

struct RoomUsage: View {
  let source: RoomUsageSource
  let siteOwner: Bool
  let request: RoomRequest
  @State private var receipt = Field()
  @State private var failure = ""
  @State private var loading = false

  private func load() async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    do {
      let next = try await request(source.summary)
      try Task.checkCancellation()
      guard next["calls"].exists else { throw ArenaError.invalid }
      receipt = next
      failure = ""
    } catch {
      guard !Task.isCancelled else { return }
      receipt = Field()
      failure = error.localizedDescription
    }
  }

  var body: some View {
    let calls = receipt["calls"].rows
    let groups = Dictionary(grouping: calls, by: { $0["model"].text })
    List {
      if !failure.isEmpty {
        Text(failure).foregroundStyle(.orange)
        Button(tr("重试", "Retry")) { Task { await load() } }
      } else if !receipt.exists {
        ProgressView()
      } else if calls.isEmpty {
        Text(tr("暂无 AI 调用记录", "No AI calls recorded"))
      } else {
        Section(tr("按模型统计 · 已知 Token", "By model · Known tokens")) {
          ForEach(groups.keys.sorted(), id: \.self) { model in
            let rows = groups[model] ?? []
            let failures = rows.filter { !$0["error"].text.isEmpty }
            VStack(alignment: .leading, spacing: 5) {
              Text(model).font(.headline)
              Text(tr("\(rows.count) 次", "\(rows.count) calls") + " · " + seconds(rows))
              if !failures.isEmpty {
                Text(tr("\(failures.count) 次失败", "\(failures.count) failed") + " · " + seconds(failures))
                  .foregroundStyle(.orange)
              }
              TokenCountText(count: tokens(rows)).foregroundStyle(.secondary)
            }.font(.footnote).padding(.vertical, 3)
          }
        }
        Section(tr("逐次调用", "Calls")) {
          ForEach(calls.indices, id: \.self) { i in
            let row = calls[i]
            if siteOwner && receipt["details"].flag && row["seq"].int > 0 {
              NavigationLink {
                if let body = source.detail(row["seq"].int, siteOwner: siteOwner, response: receipt) {
                  RoomCallDetail(payload: body, request: request)
                }
              } label: { call(row) }.accessibilityIdentifier("api-call-\(row["seq"].int)")
            } else { call(row) }
          }
        }
      }
    }.arenaForm().navigationTitle(tr("AI 用量", "AI usage")).navigationBarTitleDisplayMode(.inline)
      .task { if !receipt.exists { await load() } }
      .refreshable { await load() }
      .toolbar {
        Button { Task { await load() } } label: {
          Label(tr("刷新", "Refresh"), systemImage: "arrow.clockwise")
        }.disabled(loading)
      }
  }

  private func seconds(_ calls: [Field]) -> String {
    guard calls.allSatisfy({ $0["seconds"].exists }) else { return "—" }
    return String(format: "%.2f s", calls.reduce(0.0) { $0 + $1["seconds"].double })
  }

  private func tokens(_ calls: [Field]) -> TokenCount {
    let labels = [(tr("输入", "In"), "input"), (tr("输出", "Out"), "output"),
                  (tr("缓存", "Cache"), "cached"), (tr("推理", "Reasoning"), "reasoning")]
    return TokenCount(labels.map { label, key in
      let known = calls.compactMap { $0[key].exists ? $0[key].int : nil }
      return (label, known.isEmpty ? nil : known.reduce(0, +))
    })
  }

  private func call(_ row: Field) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Label(row["seat"].text + " · " + row["model"].text, systemImage: "cpu").font(.headline)
      HStack {
        Text(gameText(row["phase"].text) + " · \(row["turn"].int)")
        Spacer()
        Text(seconds([row])).monospacedDigit()
      }
      if !row["error"].text.isEmpty { Text(row["error"].text).foregroundStyle(.orange) }
      Text(tokens([row]).exact).foregroundStyle(.secondary)
      if row["created"].double > 0 {
        Text(Date(timeIntervalSince1970: row["created"].double), format: .dateTime.month().day().hour().minute().second())
          .foregroundStyle(.secondary)
      }
    }.font(.subheadline).padding(.vertical, 8)
  }
}

private struct RoomCallDetail: View {
  let payload: [String: Any]
  let request: RoomRequest
  @State private var data = Field()
  @State private var failure = ""
  @State private var attempt = 0

  var body: some View {
    List {
      if !failure.isEmpty {
        Text(failure).foregroundStyle(.orange)
        Button(tr("重试", "Retry")) { attempt += 1 }
      } else if !data.exists { ProgressView() }
      else {
        let messages = data["request"]["messages"].rows
        let reply = data["response"]["choices"][0]["message"]
        if !messages.isEmpty {
          Section(tr("提示词", "Messages")) {
            ForEach(messages.indices, id: \.self) { i in
              let message = messages[i]
              VStack(alignment: .leading, spacing: 6) {
                Text(message["role"].text).font(.footnote.bold()).foregroundStyle(Color.ice)
                Text(verbatim: message["content"].stringValue ?? message.formattedJSON ?? "")
              }
            }
          }
        }
        let reasoning = reply["reasoning_content"].stringValue ?? reply["reasoning"].text
        if !reasoning.isEmpty {
          Section(tr("推理内容", "Reasoning")) { Text(verbatim: reasoning) }
        }
        if !reply["content"].text.isEmpty {
          Section(tr("回复", "Reply")) { Text(verbatim: reply["content"].text) }
        }
        if let json = data.formattedJSON {
          DisclosureGroup(tr("完整请求与响应", "Full request and response")) {
            Text(verbatim: json).font(.system(.caption, design: .monospaced))
          }
        }
      }
    }.font(.subheadline).textSelection(.enabled)
      .arenaForm()
      .navigationBarTitleDisplayMode(.inline)
      .navigationTitle(tr("调用详情", "Call details"))
      .task(id: attempt) {
        failure = ""
        do {
          let next = try await request(payload)
          try Task.checkCancellation()
          guard next["request"].exists || next["response"].exists else { throw ArenaError.invalid }
          data = next
        } catch {
          if !Task.isCancelled { failure = error.localizedDescription }
        }
      }
  }
}
