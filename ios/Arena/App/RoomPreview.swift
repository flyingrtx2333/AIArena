#if DEBUG && targetEnvironment(simulator)
  import SwiftUI

  // Offline UI tests. No player session, network writes or AI calls.
  struct RoomSpeechPreview: View {
    @State private var text = ""
    @State private var result = ""

    var body: some View {
      let prompt = Field(["limit": 6, "required": true, "choices": ["keep": "只作陈述"]] as [String: Any])
      VStack(alignment: .leading, spacing: 12) {
        Text("最后申辩").font(.headline)
        RoomActionChoices(prompt: prompt, speech: $text, busy: false) { option, line in
          result = option + "-" + line
        }
        Text(result)
      }.padding().preferredColorScheme(.dark)
    }
  }

  struct JoinRoomPreview: View {
    @State private var open = true
    @State private var selected = ""

    var body: some View {
      Text(selected)
        .sheet(isPresented: $open) {
          JoinRoomSheet { request in
            if request.code == "111111" {
              // Simulate a late response even if the transport ignores cancellation.
              try? await Task.sleep(for: .seconds(8))
            }
            if request.joining {
              let seat = request.payload["seat"] ?? ""
              guard request.payload["offer"] == request.code + seat else { throw ArenaError.invalid }
              return Field(["seats": [seat], "selected": request.code + "-" + seat] as [String: Any])
            }
            let choices = (2...12).map { number in
              ["seat": String(number), "position": "\(number) 号", "offer": request.code + String(number)]
            }
            return Field(["title": "狼人杀", "host": request.code, "choices": choices] as [String: Any])
          } enter: { room in
            selected = room["selected"].text
            open = false
          }
        }
    }
  }

  struct FlagPracticePreview: View {
    let spectator: Spectator
    init() {
      spectator = Spectator(StageRoute(game: .junqi, practice: true), Library())
      let state = Field.load("junqi-2")["frames"][0]["state"]
      spectator.frame = state
      spectator.flagsStage.load(Field(), state, animate: false)
      spectator.setup = true
    }
    var body: some View {
      FlagsView(s: spectator, perspective: {},
                speed: ReplaySpeedButton(rate: 1, pause: {}, close: {}, choose: { _ in }))
    }
  }

  struct RoomPreview: View {
    @State private var inRoom = true
    @State private var turn = CommandLine.arguments.contains("-deployArmy") ? 0 : 2
    @State private var guesses: [String] = []
    @State private var messages: [[String: Any]] = (1...40).map { i in
      [
        "id": "t\(i)", "turn": i / 20, "seat": i % 2 == 0 ? "B" : "C",
        "quip": i % 2 == 0 ? "下一步怎么走？" : "守住中路，等我过来。",
      ]
    }
    private static let frames = Field.load("junqi-2")["frames"].rows
    var body: some View {
      let frame = Self.frames[turn]["state"]
      let state: [String: Any] = [
        "turn": turn, "max_turns": 200, "phase": turn == 0 ? "deploy" : "play", "active": frame["active"].text,
        "board": frame["board"].strings.map { FlagVision.piece($0, frame["players"], "A") },
        "markHints": [String: Any](),
        "marks": guesses.isEmpty ? [:] : ["90": ["ranks": guesses]],
        "players": ["A", "B", "C", "D"].reduce(into: [String: Any]()) { players, key in
          players[key] = ["alive": true, "count": frame["players"][key]["count"].int]
        },
        "log": frame["log"].rows.map { row -> [String: Any] in
          [
            "turn": row["turn"].int, "seat": row["seat"].text, "path": row["path"].numbers,
            "enemy": row["enemy"].text, "outcome": row["outcome"].text,
          ]
        }, "chat": messages,
      ]
      var sample: [String: Any] = [
        "phase": "playing", "me": "A", "state": state, "owner": true, "canChat": true,
        "stamp": "\(turn)-\(messages.count)-\(guesses)", "markGame": "test", "surrender": "team",
        "seats": [
          "A": ["human": true, "avatar": "kimi", "name": "南风"],
          "B": ["model": "deepseek", "name": "DeepSeek"],
          "C": ["model": "glm", "name": "智谱"],
          "D": ["model": "gemini", "name": "Gemini"],
        ],
      ]
      if turn == 0 {
        sample["prompt"] = ["ticket": "setup", "choices": ["deploy": "布阵"]]
      } else if turn == 2 {
        sample["prompt"] = [
          "ticket": "first", "legal": ["4": ["90": true]], "choices": ["4-90": "走棋"],
        ]
      }
      return NavigationStack {
        Text("房间大厅").accessibilityIdentifier("fixture-hall")
          .navigationDestination(isPresented: $inRoom) {
            ArmyRoom(
              room: Field(sample), busy: false, error: "", disconnected: false,
              onAction: { action, body in
                if action == "mark", body["piece"] as? String == "D90", body["markGame"] as? String == "test" {
                  guesses = body["ranks"] as? [String] ?? []
                }
              }, onAct: { _, _ in turn = 3; guesses = [] }, onLeaveView: { inRoom = false },
              onCloseRoom: {}, onRefresh: {},
              onChat: { payload in
                var row: [String: Any] = [
                  "id": "t\(messages.count + 1)", "turn": turn, "seat": "A",
                  "to": payload["to"] as? String ?? "", "quip": payload["text"] as? String ?? "",
                  "expression": payload["expression"] as? String ?? "",
                ]
                if payload["piece"] as? String == "D90" && payload["ranks"] == nil {
                  row["square"] = 90
                }
                messages.append(row)
              }
            )
            .toolbar(.hidden, for: .navigationBar)
          }
      }
      .preferredColorScheme(.dark)
    }
  }

  // Simulate public stage changes without ever creating a private role for another seat.
  struct CouncilPreview: View {
    private static let speechLimit = CommandLine.arguments.contains("-shortSpeech") ? 6 : 300
    @State private var inRoom = true
    @State private var thinker = 0
    private static let thinking = CommandLine.arguments.contains("-thinkingSeats")
    private static let cutaway = CommandLine.arguments.contains("-speechCutaway")
    @State private var step = Self.cutaway ? 1 : 0
    var body: some View {
      let keys = ["A", "B", "C", "D", "E", "F", "G", "H"]
      var players: [String: Any] = Dictionary(
        uniqueKeysWithValues: keys.map { ($0, ["alive": true]) })
      players["A"] = ["alive": true, "role": "villager", "role_name": "村民"]
      let models = ["qwen", "nvidia", "deepseek", "zhipu", "mistral", "openai", "hunyuan", "gemini"]
      let names = ["测试玩家", "Nemotron", "蓝色大肥鱼", "智谱", "Mistral", "GPT", "混元四", "Gemini"]
      var seats = [String: Any]()
      for (i, key) in keys.enumerated() {
        seats[key] = ["name": names[i], "human": key == "A", "avatar": models[i]]
      }
      if Self.cutaway {
        players["A"] = ["alive": true, "role": "wolf", "role_name": "狼人", "team": "wolf"]
      }
      var state: [String: Any] = [
        "phase": step == 0 ? "night" : step == 1 ? "signup" : "day_speech",
        "day": 1, "players": players, "speech_limit": Self.speechLimit,
      ]
      if CommandLine.arguments.contains("-longJournal") {
        state["log"] = (1...44).map { ["type": "speech", "seat": "H", "day": 1, "turn": $0,
          "text": "Journal-\($0)"] as [String: Any] }
      }
      var sample: [String: Any] = [
        "phase": "playing", "seats": seats, "me": "A", "state": state,
        "nightStage": step == 0 ? "wolf" : "",
      ]
      if Self.thinking {
        let speaker = ["H", "B", "F"][thinker]
        state["speaker"] = speaker
        state["phase"] = "day_speech"
        sample["state"] = state
        sample["nightStage"] = ""
        sample["thinking"] = speaker
      }
      if Self.cutaway && step >= 2 {
        state["log"] = [
          ["type": "speech", "seat": "H", "day": 1, "turn": 1,
           "text": "昨晚是个平安夜，挺好。不过头一天大家都没啥信息，全凭感觉聊。我先听听后面几位怎么说，尤其想知道大家对警长竞选的看法。先说到这里，过。"]
        ]
        sample["state"] = state
        sample["explodeTicket"] = "fixture-only"
      }
      if step > 0 && step <= 2 {
        sample["prompt"] = [
          "ticket": String(step), "title": step == 1 ? "竞选警长" : "轮到你发言",
          "limit": step == 1 ? 0 : Self.speechLimit, "text": step == 1 ? "" : "公开发言，留空放弃",
          "choices": ["done": step == 1 ? "不上警" : "说完了"],
        ]
      }
      return NavigationStack {
        Text("房间大厅").accessibilityIdentifier("fixture-hall")
          .navigationDestination(isPresented: $inRoom) {
            CouncilRoom(
              room: Field(sample), busy: false, error: "", disconnected: false,
              onAction: { _, _ in }, onAct: { _, _ in step += 1 }, onLeaveView: { inRoom = false },
              onCloseRoom: {}, onRefresh: {}, soundOn: false,
              toggleSound: { if Self.thinking { thinker = (thinker + 1) % 3 } }
            )
            .toolbar(.hidden, for: .navigationBar)
            .overlay(alignment: .topTrailing) {
              if !Self.thinking && step == 0 {
                Button("天亮") { step = 1 }.buttonStyle(.borderedProminent)
                  .accessibilityIdentifier("fixture-dawn")
              }
            }
          }
      }.preferredColorScheme(.dark)
    }
  }

  struct OwnerMatchPreview: View {
    @State private var done = false
    @State private var running = CommandLine.arguments.contains("-runningMatch")
    @State private var restored = false

    var body: some View {
      if restored {
        Text("offline-restored")
      } else if done {
        Text("offline-created")
      } else {
        OwnerMatchSheet(draft: OwnerMatch(.mafia), load: {
          let seats = Dictionary(uniqueKeysWithValues: "ABCDEFGH".enumerated().map {
            (String($0.element), $0.offset.isMultiple(of: 2) ? "fixture|a" : "fixture|b")
          })
          return Field(["id": 1, "running": running, "busy": false, "spectator": false,
            "models": ["fixture|a": "Gemini", "fixture|b": "GPT"],
            "matches": [["id": 1, "result": "", "config": ["models": seats]]]])
        }, send: { body in
          guard body["id"] as? Int == 1 else { throw CancellationError() }
          if running && body["action"] as? String == "pause" { running = false; return }
          if !running && body["action"] as? String == "play" { restored = true; return }
          guard body["action"] as? String == "new",
            let seats = body["models"] as? [String: String], seats["A"] == "fixture|b", seats.count == 8 else { throw CancellationError() }
        }, created: { done = true })
        .preferredColorScheme(.dark).tint(.ice)
      }
    }
  }
#endif
