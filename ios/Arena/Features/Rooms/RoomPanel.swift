import SwiftUI

enum PlayerPanel: String, Identifiable {
  case member, rooms
  var id: String { rawValue }
}

struct RoomEntry: View {
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        Image(systemName: "person.2.fill").foregroundStyle(Color.ice)
        Text(tr("真人房间", "Player rooms")).font(.headline)
        Spacer()
        Text(tr("创建 / 加入", "Create / Join")).font(.subheadline).foregroundStyle(Color.dim)
        Image(systemName: "chevron.right").foregroundStyle(Color.dim)
      }.padding(16).plate(16)
    }.buttonStyle(.plain).accessibilityIdentifier("rooms")
  }
}

struct RoomPanel: View {
  let library: Library
  @Environment(\.scenePhase) private var phase
  private var account: PlayerAccount { library.account }
  @State private var index = Field()
  @State private var offers = Field()
  @State private var room = Field()
  @State private var code = ""
  @State private var game = "mafia"
  @State private var size = 6
  @State private var speech = ""
  @State private var busy = false
  @State private var revision = 0
  @State private var error = ""
  @State private var disconnected = false
  @State private var closing = ""
  @State private var login = false
  private var games: Field { index["games"] }
  private var seat: String { room["me"].text }
  private var host: Bool { room["owner"].flag }
  private var waiting: Bool { room["phase"].text == "lobby" }
  private var id: String { room["id"].text }

  private func load(_ action: String, _ payload: [String: Any] = [:], poll: Bool = false) async {
    guard !busy, account.signedIn else { return }
    if !poll {
      busy = true
      revision += 1
      error = ""
    }
    let token = revision
    defer { if !poll { busy = false } }
    do {
      var body: [String: Any] = ["action": action, "id": id, "ticket": room["ticket"].text]
      if poll && action == "read" && !room["prompt"]["listenMs"].exists {
        body["seen"] = room["stamp"].text
      }
      body.merge(payload) { _, new in new }
      // A site owner can sign in before choosing a public nickname.
      if account.isOwner && (action == "create" || action == "join") {
        body["name"] = account.profile["name"].text
      }
      var result = try await account.post("rooms", body)
      if (action == "lookup" || action == "join") && result["id"].exists && !result["seats"].exists
      {
        result = try await account.post("rooms", ["action": "read", "id": result["id"].text])
      }
      guard token == revision, !Task.isCancelled else { return }
      if disconnected {
        error = ""
        disconnected = false
      }
      if action == "index" {
        index = result
        if !games[game].exists { game = games.keys.first ?? "" }
        if !games[game]["sizes"].numbers.contains(size) {
          size = games[game]["sizes"].numbers.first ?? 0
        }
      } else if result["left"].flag {
        room = Field()
        offers = Field()
        index = Field()
      } else if result["choices"].exists {
        offers = result
      } else if result["seats"].exists {
        if room["prompt"]["ticket"].text != result["prompt"]["ticket"].text
          || result["id"].text != id
        {
          speech = ""
        }
        room = result
        offers = Field()
        code = ""
      }
    } catch {
      if token == revision && !Task.isCancelled {
        disconnected = poll || error is URLError
        self.error = error.localizedDescription
      }
    }
  }
  private func send(_ action: String, _ args: [String: Any] = [:]) {
    Task { await load(action, args) }
  }
  private func leaveView() {
    revision += 1
    speech = ""
    disconnected = false
    room = Field()
    offers = Field()
    error = ""
  }
  private var directory: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack {
        TextField(tr("六位房间号", "6-digit room code"), text: $code)
          .textContentType(.oneTimeCode).keyboardType(.numberPad)
          .onChange(of: code) { _, new in
            code = String(new.filter { $0.isASCII && $0.isNumber }.prefix(6))
            offers = Field()
          }
        Button(tr("加入", "Join")) { send("lookup", ["code": code]) }
          .buttonStyle(.borderedProminent).disabled(code.count != 6)
      }.padding().plate(14)
      if offers["choices"].exists {
        Text(offers["title"].text + " · " + offers["host"].text).font(.headline)
        ForEach(offers["choices"].rows.indices, id: \.self) { i in
          let offer = offers["choices"][i]
          Button(offer["position"].text + tr("  入座", "  Take seat")) {
            send("join", ["code": code, "seat": offer["seat"].text, "offer": offer["offer"].text])
          }.buttonStyle(.bordered)
        }
      }
      if !index["rooms"].rows.isEmpty {
        Text(tr("我的房间", "My rooms")).font(.headline)
        ForEach(index["rooms"].rows.indices, id: \.self) { i in
          let r = index["rooms"][i]
          Button {
            send("read", ["id": r["id"].text])
          } label: {
            HStack {
              VStack(alignment: .leading, spacing: 8) {
                Text(gameText(r["title"].text)).bold()
                Text(r["code"].text + "  ·  " + r["hostName"].text).font(.caption).foregroundStyle(
                  Color.dim)
              }
              Spacer()
              Text(
                r["phase"].text == "lobby"
                  ? "\(r["count"].int) / \(r["size"].int)"
                  : r["phase"].text == "finished" ? tr("已结束", "Ended") : tr("进行中", "Playing"))
              Image(systemName: "chevron.right")
            }.padding().plate(14)
          }.buttonStyle(.plain)
        }
      }
      if !games.keys.isEmpty {
        Text(tr("创建房间", "Create room")).font(.headline)
        VStack(spacing: 16) {
          LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
            ForEach(games.keys, id: \.self) { key in
              Button {
                game = key
                size = games[key]["sizes"].numbers.first ?? 0
              } label: {
                Text(gameText(games[key]["title"].text)).font(.subheadline.bold())
                  .foregroundStyle(game == key ? Color.ice : .white)
                  .frame(maxWidth: .infinity, minHeight: 48)
                  .background(
                    game == key ? Color.ice.opacity(0.15) : Color.white.opacity(0.06),
                    in: RoundedRectangle(cornerRadius: 12))
              }
            }
          }
          Picker(tr("人数", "Players"), selection: $size) {
            ForEach(games[game]["sizes"].numbers, id: \.self) { n in
              Text("\(n)" + tr(" 人", " seats")).tag(n)
            }
          }.pickerStyle(.segmented)
          Button {
            send("create", ["game": game, "size": size])
          } label: {
            Text(tr("创建", "Create")).frame(maxWidth: .infinity, minHeight: 36)
          }.buttonStyle(.borderedProminent)
        }.padding().plate()
      }
    }
  }
  private var table: some View {
    VStack(alignment: .leading, spacing: 15) {
      Button {
        leaveView()
      } label: {
        Label(tr("我的房间", "My rooms"), systemImage: "chevron.left")
      }
      HStack {
        Text(gameText(room["title"].text)).font(.title3.bold())
        Spacer()
        Text(room["code"].text).mono(21).textSelection(.enabled)
      }
      if !waiting { play.id(id + seat) }
      if waiting || !["mafia", "sanguo"].contains(room["game"].text) {
        let faces = RoomFaces(room["seats"])
        ForEach(room["seats"].keys, id: \.self) { key in
          let player = room["seats"][key]
          HStack {
            faces.face(key)
            Text(gameText(player["position"].text)).font(.caption).foregroundStyle(Color.dim)
            Text(player["name"].text).font(.subheadline.bold()).lineLimit(2)
            if key == seat { Text(tr("我", "Me")).foregroundStyle(Color.ice) }
            Spacer()
            if waiting && host && (player["reserved"].flag || !player["human"].flag) {
              Button(player["reserved"].flag ? tr("取消预留", "Cancel") : tr("开放座位", "Invite")) {
                send(
                  player["reserved"].flag ? "cancel_invite" : "reserve",
                  ["seat": key, "byCode": true])
              }
            } else if player["host"].flag {
              Image(systemName: "crown.fill").foregroundStyle(.yellow)
            } else if player["ready"].flag {
              Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
            } else if !player["human"].flag {
              Text("AI").foregroundStyle(Color.dim)
            }
          }.font(.footnote).padding(.horizontal, 12).frame(minHeight: 48).plate(12)
        }
      }
      if waiting {
        if room["game"].text == "mafia" {
          Toggle(
            tr("自由插话", "Free interruptions"),
            isOn: Binding(
              get: { room["free_interruption"].flag },
              set: { send("free_interruption", ["enabled": $0]) }
            )
          )
          .disabled(!host)
          .padding(.horizontal, 12)
          Text(
            tr(
              "关闭时按顺序发言，AI 仍会旁听并更新判断",
              "When off, turns stay ordered and AI still listens and updates its assessment.")
          )
          .font(.caption).foregroundStyle(Color.dim)
        }
        if host {
          Button(tr("开始对局", "Start match")) { send("start") }.buttonStyle(.borderedProminent)
        } else {
          let ready = room["seats"][seat]["ready"].flag
          HStack {
            Button(ready ? tr("取消准备", "Unready") : tr("准备", "Ready")) {
              send("ready", ["ready": !ready])
            }
            .buttonStyle(.borderedProminent)
            Spacer()
            Button(tr("退出房间", "Leave room"), role: .destructive) { send("leave") }
          }
        }
      }
      if host {
        Button(tr("解散房间", "Close room"), role: .destructive) {
          closing = room["closeVersion"].text
        }.confirmationDialog(
          tr("解散后所有人都将退出房间", "Close the room for everyone?"),
          isPresented: Binding(get: { !closing.isEmpty }, set: { if !$0 { closing = "" } }),
          titleVisibility: .visible
        ) {
          Button(tr("解散", "Close room"), role: .destructive) {
            send("close", ["closeVersion": closing])
          }
        }
      }
    }
  }
  @ViewBuilder private var play: some View {
    let faces = RoomFaces(room["seats"])
    let prompt = room["prompt"]
    let state = room["state"]
    let key = room["game"].text
    let ticket = prompt["ticket"].text
    let act: (String, String) -> Void = { choice, text in
      guard !ticket.isEmpty else { return }
      send("act", ["ticket": ticket, "choice": choice, "text": text])
    }
    if !state["result"].text.isEmpty && key != "sanguo" {
      Text(gameText(state["result"].text)).bold()
    }
    if key == "junqi" {
      ArmyRoom(room: room, submit: act).id(id + seat + room["match"].text)
    } else if key == "sanguo" {
      SignalTable(
        state: state, me: seat, moves: prompt["moves"],
        label: { room["seats"][$0]["name"].text }, choose: { act($0, "") })
    } else if key == "mafia" {
      CouncilRoom(room: room)
      if room["floor"].exists {
        Button(tr("举手发言", "Raise hand")) {
          send("raise", ["floor": room["floor"].text, "match": room["match"].text])
        }
        .buttonStyle(.bordered)
      } else if room["requested"].flag {
        Text(tr("已举手", "Hand raised")).foregroundStyle(Color.ice)
      }
    } else if key == "tycoon" {
      ForEach(state["players"].keys, id: \.self) { side in
        let p = state["players"][side]
        HStack {
          faces.face(side, size: 24)
          Text(room["seats"][side]["name"].text).bold()
          Text(gameText(state["board"][p["pos"].int]["name"].text))
          Spacer()
          Text(tr("现金", "Cash") + " \(p["cash"].int) · " + tr("地产", "Plots") + " \(p["plots"].int)")
        }.font(.caption).foregroundStyle(side == seat ? Color.ice : .white)
      }
    }
    if room["paused"].flag {
      Text(room["pause_reason"].text.isEmpty ? tr("已暂停", "Paused") : room["pause_reason"].text)
      if host { Button(tr("恢复", "Resume")) { send("resume") } }
    } else if prompt.exists && key != "junqi" && key != "sanguo" {
      Text(gameText(prompt["title"].text)).font(.headline)
      if !prompt["hint"].text.isEmpty {
        Text(gameText(prompt["hint"].text)).foregroundStyle(Color.dim)
      }
      if prompt["listenMs"].exists {
        let seconds = (prompt["listenMs"].int + 999) / 1000
        Text(tr("剩余 \(seconds) 秒", "\(seconds) s left")).font(.caption.monospacedDigit())
          .foregroundStyle(Color.sand)
      }
      let limit = prompt["limit"].int
      if limit > 0 {
        TextField(
          prompt["text"].text.isEmpty ? tr("输入发言", "Message") : gameText(prompt["text"].text),
          text: $speech, axis: .vertical
        )
        .lineLimit(1...5).padding().plate(12)
        .onChange(of: speech) { _, value in
          speech = String(
            value.replacingOccurrences(of: "\n", with: " ").unicodeScalars.prefix(limit).map(
              String.init
            ).joined())
        }
        Text("\(speech.unicodeScalars.count) / \(limit)").font(.caption).foregroundStyle(Color.dim)
      }
      let choices = prompt["choices"]
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 128))], spacing: 8) {
        ForEach(choices.keys.isEmpty ? [""] : choices.keys, id: \.self) { option in
          Button {
            act(option, speech)
          } label: {
            Text(
              choices[option].text.isEmpty ? tr("确认", "Confirm") : gameText(choices[option].text)
            )
            .frame(maxWidth: .infinity, minHeight: 36)
          }.buttonStyle(.bordered)
            .disabled(
              prompt["required"].flag
                && speech.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }
    if key != "sanguo" {
      let log = state["log"].rows
      let entries = key == "mafia" ? Array(log.suffix(30).reversed()) : Array(log.prefix(16))
      ForEach(entries.indices, id: \.self) { i in
        let event = entries[i]
        let name = room["seats"][event["seat"].text]["name"].text
        VStack(alignment: .leading, spacing: 3) {
          if !name.isEmpty {
            HStack(spacing: 6) {
              faces.face(event["seat"].text, size: 24)
              Text(name).font(.caption.bold()).foregroundStyle(Color.ice)
            }
          }
          Text(gameText(event["text"].text)).font(.subheadline)
        }
      }
    }
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 16) {
        if account.signedIn {
          if id.isEmpty { directory } else { table }
        } else {
          Image(systemName: "person.2.fill").font(.system(size: 56)).foregroundStyle(Color.ice)
            .padding(.top, 56)
          Text(tr("登录后创建或加入房间", "Sign in to create or join rooms")).font(.headline)
          Button(tr("登录 / 注册", "Sign in / Join")) { login = true }
            .buttonStyle(.borderedProminent).accessibilityIdentifier("rooms-login")
        }
      }.disabled(busy).padding(20).frame(maxWidth: 560)
    }.refreshable { await load(id.isEmpty ? "index" : "read") }
      .safeAreaInset(edge: .bottom) {
        if !error.isEmpty {
          Button {
            error = ""
            if disconnected { send(id.isEmpty ? "index" : "read") }
          } label: {
            Text(error + (disconnected ? tr(" · 刷新", " · Refresh") : ""))
          }.foregroundStyle(.orange).padding().plate().padding()
        }
      }
      .overlay { if busy { ProgressView().padding().plate() } }
      .navigationTitle(tr("真人房间", "Player rooms")).navigationBarTitleDisplayMode(.inline)
      .navigationDestination(isPresented: $login) { MemberPanel(library: library) }
      .onChange(of: account.ref) { _, _ in
        leaveView()
        index = Field()
        login = false
      }
      .task(id: account.ref + id + String(phase == .active)) {
        guard phase == .active, account.signedIn else { return }
        while !Task.isCancelled {
          await load(id.isEmpty ? "index" : "read", poll: true)
          try? await Task.sleep(
            for: .seconds(id.isEmpty ? 10 : room["game"].text == "mafia" && !waiting ? 1 : 3))
        }
      }
  }
}
