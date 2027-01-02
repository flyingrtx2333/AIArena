import SwiftUI

private extension MysteryBook {
  var opening: String {
    switch self {
    case .fog:
      tr("雾港停航的夜里，灯塔竟敲了七声。守灯人死在熄灭的灯下，桌上的海难赔偿名册少了一页。三座哨亭都看见了离塔的人，恰有一份口供被换过。",
         "Seven bells sound from a dark lighthouse. The keeper is dead and a page is missing from the claims register. One of the three watch posts gave a false account.")
    case .rail:
      tr("列车穿过雪岭隧道，列车长倒在上锁的邮车里。车门自动落锁，唯一的来客刷了自己的通行证。列车时钟刚被拨过，车上的午夜和站台上的午夜相差几分钟？",
         "The conductor is found in a locked mail car. Its only visitor used their own pass. Someone changed the train clock. How many minutes separate midnight on board from midnight at the station?")
    case .snow:
      tr("风雪封山。救援队收到两份互相冲突的撤离令，译电员死在发报机前。有人用本人的值守章发出了假令。天亮前，六个人既要揪出内鬼，也得选对救援队的撤离路线。",
         "A rescue team receives conflicting evacuation orders. The radio operator is dead. Find the traitor and the right escape route before dawn.")
    }
  }
}

struct MysteryPracticeSession {
  let token: String
  let book: MysteryBook
  let turn: Int

  init?(_ data: Field) {
    guard let state = data["frames"].rows.last, state["turn"].exists,
      let book = MysteryBook(rawValue: state["script"].text),
      !data["token"].text.isEmpty, state["mine"].exists else { return nil }
    self.book = book
    turn = state["turn"].int
    token = data["token"].text
  }

  func move(_ choice: String, text: String) -> [String: Any] {
    ["action": "move", "token": token, "turn": turn, "choice": choice, "text": text]
  }

  static func game(_ state: Field, avatar: String = "") -> MysteryCase {
    var seats = [String: [String: Any]]()
    for (i, key) in state["seats"].strings.enumerated() {
      seats[key] = ["human": key == "A", "name": state["players"][key]["name"].text,
                    "model": RoomFaces.local[i % RoomFaces.local.count]]
    }
    seats["A"]?["avatar"] = avatar
    let room = Field(["me": "A", "seats": seats,
                      "phase": state["result"].text.isEmpty ? "playing" : "finished"] as [String: Any])
    return MysteryCase(room: room, state: state)
  }
}

struct MysteryPractice: View {
  let library: Library
  let request: ([String: Any]) async throws -> Field
  @Environment(\.dismiss) private var dismiss
  @State private var book: MysteryBook
  @State private var page = Field()
  @State private var busy = false
  @State private var failure = ""
  @State private var refreshNeeded = false
  @State private var reset = false
  @State private var pending: [String: Any]?

  init(library: Library, book: MysteryBook?, request: @escaping ([String: Any]) async throws -> Field = {
    try await MatchService.shared.read(.mystery, "practice", post: $0)
  }) {
    self.library = library
    self.request = request
    _book = State(initialValue: book ?? library.mysterySession?.book ?? .fog)
  }

  private func submit(_ body: [String: Any]) async {
    guard !busy else { return }
    busy = true
    failure = ""
    let owner = library.account.ref
    defer { busy = false }
    do {
      let data = try await request(body)
      guard !Task.isCancelled, library.account.ref == owner else { return }
      guard let session = MysteryPracticeSession(data) else { throw ArenaError.invalid }
      page = data
      library.mysterySession = data["frames"].rows.last?["result"].text.isEmpty == true ? session : nil
      book = session.book
      refreshNeeded = false
    } catch {
      if let e = error as? MatchService.ResponseError, e.status == 400, body["action"] as? String == "resume" {
        library.mysterySession = nil
        page = Field()
        refreshNeeded = false
        failure = tr("试玩已过期，请重新开局", "Practice expired. Start a new game.")
      } else {
        refreshNeeded = body["action"] as? String == "move" || refreshNeeded
        failure = MatchService.failureTitle(error)
      }
    }
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if !failure.isEmpty { Text(failure).font(.subheadline).foregroundStyle(.orange) }
          if refreshNeeded || !page.exists {
            if let saved = library.mysterySession {
              Button {
                pending = ["action": "resume", "token": saved.token]
              } label: {
                Label(tr("继续", "Resume") + " · " + saved.book.title, systemImage: "play.fill")
                  .frame(maxWidth: .infinity, minHeight: 36)
              }.buttonStyle(.bordered).accessibilityIdentifier("solo-resume")
            }
          }
          if let state = page["frames"].rows.last {
            let game = MysteryPracticeSession.game(state, avatar: library.account.profile["avatar"].text)
            MysteryHeader(game: game)
            if let session = library.mysterySession, page["prompt"].exists {
              MysteryActions(game: game, prompt: page["prompt"], busy: busy || refreshNeeded) { key, text in
                pending = session.move(key, text: text)
              }.id(session.turn)
            } else if game.solution.exists {
              Button(tr("再来一局", "Play again")) { page = Field() }.buttonStyle(.borderedProminent)
            }
            MysteryRecords(game: game)
          } else {
            MysteryBooks(current: book.rawValue, canChoose: true) { key in
              if let value = MysteryBook(rawValue: key) { book = value }
            }
            Text(book.opening).foregroundStyle(Color.dim).font(.body).lineSpacing(6).fixedSize(horizontal: false, vertical: true)
              .padding(.vertical, 8)
            Button {
              if library.mysterySession != nil { reset = true }
              else { start() }
            } label: {
              Text(tr("开始试玩", "Start practice")).font(.headline).frame(maxWidth: .infinity, minHeight: 36)
            }.buttonStyle(ArenaAction())
              .accessibilityIdentifier("solo-new")
          }
        }.padding(16).frame(maxWidth: 580).frame(maxWidth: .infinity).disabled(busy)
      }.scrollDismissesKeyboard(.interactively).background(Color.ink.ignoresSafeArea())
        .overlay { if busy { ProgressView().padding().background(.regularMaterial, in: Circle()) } }
        .navigationTitle(tr("剧本杀 · 单人试玩", "Mystery · Practice")).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("关闭", "Close")) { dismiss() } } }
        .confirmationDialog(tr("开始新剧本会替换当前试玩进度", "Replace your current practice game?"),
                            isPresented: $reset, titleVisibility: .visible) {
          Button(tr("重新开始", "Restart"), role: .destructive) { start() }
        }
        .arenaSwipeBack { dismiss() }
        .task(id: pending != nil) {
          guard let body = pending else { return }
          await submit(body)
          pending = nil
        }
    }.preferredColorScheme(.dark).tint(.ice)
  }

  private func start() { pending = ["action": "new", "script": book.rawValue] }
}
