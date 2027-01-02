import SwiftUI

struct OwnerMatch {
  let game: Game
  var count: Int
  var choices = [String: String]()
  var program = true
  var teams = false
  var book: MysteryBook = .fog
  let seed = Int.random(in: 1...2_147_483_647)

  init(_ game: Game) {
    self.game = game
    count = game.entry?.mobile?.defaultCount ?? 0
  }

  var counts: [Int] {
    game.entry?.mobile?.counts?.filter { (1...12).contains($0) } ?? []
  }
  var seats: [String] { "ABCDEFGHIJKL".prefix(count).map(String.init) }

  func options(_ status: Field) -> [String] {
    var keys = status["models"].keys.filter { $0.contains("|") }
    let policy = game.entry?.mobile?.local
    if policy == "always" || (policy == "advertised" && status["models"]["local"].exists) {
      keys.insert("local", at: 0)
    }
    return keys
  }

  static func unfinished(_ id: Int, status: Field) -> Bool {
    guard let match = status["matches"].rows.first(where: { $0["id"].int == id }),
      match.keys.contains("result") else { return false }
    // Star Orbit publishes null while playing and an object when settled.
    let result = match["result"]
    return !result.exists || result.stringValue == ""
  }

  static func restore(_ id: Int, status: Field) -> [String: Any]? {
    guard id > 0, status["id"].int == id, status["spectator"].exists, !status["spectator"].flag,
      status["running"].exists, !status["running"].flag, status["busy"].exists, !status["busy"].flag,
      unfinished(id, status: status) else { return nil }
    return ["action": "play", "id": id]
  }

  func body(_ status: Field) -> [String: Any]? {
    let available = options(status)
    guard counts.contains(count), status["id"].int > 0,
      status["spectator"].exists, !status["spectator"].flag,
      !status["running"].flag, !status["busy"].flag,
      seats.allSatisfy({ available.contains(choices[$0] ?? "") }) else { return nil }
    let models = choices.filter { seats.contains($0.key) }
    var result: [String: Any] = ["action": "new", "id": status["id"].int, "seed": seed]
    if game == .starorbit {
      guard let limit = game.entry?.mobile?.turnLimit else { return nil }
      result["config"] = ["models": models, "limit": limit] as [String: Any]
    } else {
      result["models"] = models
      result["count"] = count
    }
    if game == .mystery { result["script"] = book.rawValue }
    if game == .tank {
      result["decision_mode"] = program ? "program" : "realtime"
      result["team_mode"] = count == 8 && teams
      result["max_turns"] = game.entry?.mobile?.turnLimit
    }
    return result
  }
}

struct OwnerMatchSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State var draft: OwnerMatch
  let load: () async throws -> Field
  let send: ([String: Any]) async throws -> Void
  let created: () -> Void
  @State private var status = Field()
  @State private var working = false
  @State private var confirming = false
  @State private var pausedID: Int?
  @State private var confirmExit = false
  @State private var error = ""
  private var options: [String] { draft.options(status) }
  private var running: Bool { status["running"].flag }
  private var blocked: Bool { running || status["busy"].flag }
  private func reloadStatus() async throws {
    status = try await load()
    if let pausedID, status["id"].int != pausedID || running || !OwnerMatch.unfinished(pausedID, status: status) {
      self.pausedID = nil
    }
  }

  private func modelLabel(_ key: String) -> String {
    if key == "local" { return tr("本地", "Local") }
    let label = status["models"][key].text
    let provider = key.prefix { $0 != "|" }
    guard let at = provider.firstIndex(of: "@") else { return label }
    let actor = String(provider[..<at])
    return (Cast.publicNames[actor] ?? actor) + " · " + label
  }

  private func refresh() async {
    working = true
    defer { working = false }
    do {
      try await reloadStatus()
      let current = status["matches"].rows.first { $0["id"].int == status["id"].int }
      for seat in draft.seats where draft.choices[seat] == nil {
        let key = current?["config"]["models"][seat].text ?? ""
        if options.contains(key) { draft.choices[seat] = key }
      }
    } catch { self.error = error.localizedDescription }
  }

  private func cancel() {
    guard !working else { return }
    if pausedID == nil { dismiss() } else { confirmExit = true }
  }

  private func restore(_ id: Int) async {
    guard !working, pausedID == id else { return }
    working = true
    defer { working = false }
    do {
      try await reloadStatus()
      guard let body = OwnerMatch.restore(id, status: status) else {
        throw MemberError(status["busy"].flag
          ? tr("原局仍在结算，请稍后重试", "The match is still resolving. Try again shortly.")
          : tr("对局状态已变化，请刷新", "Match changed. Refresh to check its status."))
      }
      try await send(body)
      pausedID = nil
      dismiss()
    } catch { self.error = error.localizedDescription }
  }

  private func submit() async {
    guard !working else { return }
    working = true
    defer { working = false }
    do {
      let previous = status
      try await reloadStatus()
      guard previous["id"].int == status["id"].int, previous["running"].flag == running else {
        throw MemberError(tr("当前对局已变化，请重新确认", "Match changed. Check again."))
      }
      if running {
        try await send(["action": "pause", "id": status["id"].int])
        pausedID = status["id"].int
        try await reloadStatus()
      } else {
        guard let body = draft.body(status) else {
          throw MemberError(tr("请检查对局状态和席位", "Check match status and seats."))
        }
        try await send(body)
        pausedID = nil
        created()
        dismiss()
      }
    } catch { self.error = error.localizedDescription }
  }

  var body: some View {
    NavigationStack {
      Form {
        if let pausedID {
          Section {
            Button(tr("恢复原局 #\(pausedID) 并退出", "Resume #\(pausedID) and exit")) { confirmExit = true }
              .accessibilityIdentifier("owner-restore")
          }
        }
        if !status.exists {
          if working { ProgressView() }
          else { Button(tr("重试", "Retry")) { Task { await refresh() } } }
        } else if blocked {
          Section(draft.game.title) {
            Text("#\(status["id"].int) · " + (running ? tr("进行中", "Running") : tr("结算中", "Resolving")))
            if running {
              Button(tr("暂停当前对局", "Pause current match")) { confirming = true }
            }
            Button(tr("刷新", "Refresh")) { Task { await refresh() } }
          }
        } else {
          Section(draft.game.title) {
            if draft.game == .mystery {
              Picker(tr("剧本", "Script"), selection: $draft.book) {
                ForEach(MysteryBook.allCases, id: \.self) { book in
                  Text(book.title).tag(book)
                }
              }
            }
            if draft.counts.count > 1 {
              Picker(tr("人数", "Players"), selection: $draft.count) {
                ForEach(draft.counts, id: \.self) { Text(String($0)).tag($0) }
              }.pickerStyle(.segmented)
            }
            if draft.game == .tank {
              Picker(tr("决策方式", "Decision mode"), selection: $draft.program) {
                Text(tr("编程", "Program")).tag(true)
                Text(tr("实时", "Real time")).tag(false)
              }
              if draft.count == 8 { Toggle("4 vs 4", isOn: $draft.teams) }
            }
          }
          Section(tr("参赛模型", "Models")) {
            if options.isEmpty { Text(tr("暂无可用模型", "No available models")) }
            else {
              ForEach(draft.seats, id: \.self) { seat in
                let side = draft.game == .tank && draft.count == 8 && draft.teams
                  ? TankSide(seat: seat)?.title : nil
                Picker(selection: Binding(
                  get: { draft.choices[seat] ?? "" }, set: { draft.choices[seat] = $0 }
                )) {
                  Text(tr("选择模型", "Select model")).tag("")
                  ForEach(options, id: \.self) { key in
                    Text(modelLabel(key)).tag(key)
                  }
                } label: {
                  HStack(spacing: 10) {
                    ParticipantFace(model: draft.choices[seat] ?? "", size: 34).accessibilityHidden(true)
                    Text(side.map { $0 + " · " + seat } ?? seat).font(.subheadline.weight(.medium))
                  }
                }.accessibilityIdentifier("owner-seat-" + seat)
              }
            }
          }
        }
      }
      .arenaForm()
      .navigationTitle(tr("新建对局", "New match"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("取消", "Cancel"), action: cancel).accessibilityIdentifier("owner-cancel")
        }
        if status.exists && !blocked {
          ToolbarItem(placement: .confirmationAction) {
            Button(tr("开局", "Start")) { confirming = true }
              .disabled(draft.body(status) == nil).accessibilityIdentifier("owner-start")
          }
        }
      }
      .disabled(working)
      .alert(running ? tr("暂停当前对局？", "Pause current match?") :
        tr("立即开始\(draft.game.title)？", "Start \(draft.game.title)?"), isPresented: $confirming) {
        Button(tr("确认", "Confirm")) { Task { await submit() } }
        Button(tr("取消", "Cancel"), role: .cancel) {}
      } message: {
        if !running && draft.seats.contains(where: { draft.choices[$0] != "local" }) {
          Text(tr("开局后将调用云端模型，可能产生费用。", "Cloud model calls may incur charges."))
        }
      }
      .confirmationDialog(tr("恢复原对局？继续运行可能产生模型费用。", "Resume the match? Model charges may apply."),
        isPresented: $confirmExit, titleVisibility: .visible, presenting: pausedID
      ) { id in
        Button(tr("恢复原局并退出", "Resume and exit")) { Task { await restore(id) } }
        Button(tr("保留暂停并退出", "Keep paused and exit")) { dismiss() }
        Button(tr("继续设置", "Keep editing"), role: .cancel) {}
      }
      .alert(error, isPresented: Binding(get: { !error.isEmpty }, set: { if !$0 { error = "" } })) {
        Button(tr("好", "OK")) { error = "" }
      }
    }
    .interactiveDismissDisabled(working || pausedID != nil)
    .arenaSwipeBack(enabled: !working) { cancel() }
    .task { await refresh() }
  }
}
