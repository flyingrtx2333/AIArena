import AVFoundation
import SwiftUI
import UIKit

private struct RoomGameOption: Identifiable {
  let id: String
  let title: String
  let sizes: [Int]
}

enum RoomLoginIntent: Equatable {
  case join
  case create(game: String, size: Int)
}

struct RoomSignIn {
  var presented = false {
    didSet { if !presented { pending = nil } }
  }
  private var pending: RoomLoginIntent?
  private var ready: RoomLoginIntent?

  mutating func begin(_ intent: RoomLoginIntent? = nil) {
    ready = nil
    pending = intent
    presented = true
  }

  mutating func accountChanged(from previous: String, to current: String) {
    ready = previous.isEmpty && !current.isEmpty ? pending : nil
    presented = false
  }

  mutating func resume() -> RoomLoginIntent? {
    defer { ready = nil }
    return ready
  }
}

struct RoomPanel: View {
  let library: Library
  var preferredGame: Game? = nil
  let back: () -> Void
  @Environment(\.scenePhase) private var phase
  private var account: PlayerAccount { library.account }

  @State private var index = Field()
  @State private var room = Field()
  @State private var speech = ""
  @State private var busy = false
  @State private var revision = 0
  @State private var error = ""
  @State private var disconnected = false
  @State private var closing = ""
  @State private var closingRoom = Field()
  @State private var removal: RoomRemoval?
  @State private var signIn = RoomSignIn()
  @State private var signInVisible = false
  private var login: Bool { signIn.presented || signInVisible }
  @State private var showJoin = false
  @State private var showWatch = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var showQuick = false
  @State private var pickingSeat: String?

  private var games: Field { index["games"] }
  private var seat: String { room["me"].text }
  private var host: Bool { room["owner"].flag }
  private var waiting: Bool { room["phase"].text == "lobby" }
  private var id: String { room["id"].text }
  private var roomRequest: RoomWatch.Request {
    let account = library.account
    let owner = account.ref
    return { payload in
      guard owner == account.ref else { throw CancellationError() }
      let response = try await account.post("rooms", payload)
      guard owner == account.ref else { throw CancellationError() }
      return response
    }
  }

  private static let fallbackGames: [RoomGameOption] = [
    RoomGameOption(id: "mafia", title: "狼人杀", sizes: [6, 8, 12]),
    RoomGameOption(id: "junqi", title: "四国军棋", sizes: [4]),
    RoomGameOption(id: "tycoon", title: "海湾大富翁", sizes: [2, 3, 4]),
    RoomGameOption(id: "mystery", title: "剧本杀", sizes: [6]),
  ]

  private func mayChoose(_ key: String) -> Bool {
    guard let game = Game(rawValue: key) else { return false }
    return account.isOwner || game.isPlayerGame
  }

  private var gameOptions: [RoomGameOption] {
    guard games.exists else { return Self.fallbackGames.filter { mayChoose($0.id) } }
    let keys = games.keys.filter(mayChoose)
    let order = ["mafia", "junqi", "tycoon", "mystery"]
    let sorted = keys.sorted {
      let a = order.firstIndex(of: $0) ?? 99
      let b = order.firstIndex(of: $1) ?? 99
      return a == b ? $0 < $1 : a < b
    }
    return sorted.map { key in
      RoomGameOption(
        id: key,
        title: games[key]["title"].text,
        sizes: games[key]["sizes"].numbers.sorted()
      )
    }
  }

  private var sortedRooms: [Field] {
    let weight = ["playing": 0, "lobby": 1, "finished": 2]
    return index["rooms"].rows.filter { mayChoose($0["game"].text) }.sorted {
      (weight[$0["phase"].text] ?? 3) < (weight[$1["phase"].text] ?? 3)
    }
  }

  private func load(_ action: String, _ payload: [String: Any] = [:], poll: Bool = false) async {
    guard !busy, account.signedIn else { return }
    if !poll {
      busy = true
      error = ""
    }
    // A chat refresh may overlap the regular poll. Ignore the older response.
    revision += 1
    let token = revision
    defer { if !poll { busy = false } }
    do {
      var body: [String: Any] = ["action": action, "id": id, "ticket": room["ticket"].text]
      if action == "claimCredits" {
        _ = try await account.post("member/credits", ["operation": "claim"])
        body["action"] = "read"
      }
      if action == "start", room["credit"].exists {
        body["points"] = room["credit"]["points"].int
        if room["credit"]["metered"].flag { body["rateVersion"] = room["credit"]["version"].int }
      }
      if poll && action == "read" && !room["prompt"]["listenMs"].exists {
        body["seen"] = room["stamp"].text
      }
      body.merge(payload) { _, new in new }
      if account.isOwner && (action == "create" || action == "quick") {
        body["name"] = account.profile["name"].text
      }
      let result = try await account.post("rooms", body)
      guard token == revision, !Task.isCancelled else { return }
      if disconnected {
        error = ""
        disconnected = false
      }
      if action == "index" {
        index = result
      } else if result["left"].flag {
        room = Field()
        index = Field()
        showJoin = false
      } else if result["seats"].exists {
        if room["prompt"]["ticket"].text != result["prompt"]["ticket"].text
          || result["id"].text != id
        {
          speech = ""
        }
        room = result
        showJoin = false
      }
    } catch {
      if token == revision && !Task.isCancelled {
        if let denied = error as? MemberError, denied.lostRoomAccess,
          !id.isEmpty, (payload["id"] as? String ?? id) == id {
          resetRoom()
          index = Field()
          self.error = denied.localizedDescription
          return
        }
        disconnected = poll || error is URLError
        self.error = error.localizedDescription
      }
    }
  }

  private func findRoom(_ request: RoomCodeRequest) async throws -> Field {
    let owner = account.ref
    guard !owner.isEmpty, showJoin else { throw CancellationError() }
    var body = request.payload
    if account.isOwner && request.joining && body["name"] == nil {
      body["name"] = account.profile["name"].text
    }
    var result = try await account.post("rooms", body)
    try Task.checkCancellation()
    guard owner == account.ref, showJoin else { throw CancellationError() }
    if result["id"].exists && !result["seats"].exists {
      result = try await account.post("rooms", ["action": "read", "id": result["id"].text])
    }
    guard owner == account.ref, showJoin else { throw CancellationError() }
    return result
  }

  private func send(_ action: String, _ args: [String: Any] = [:]) {
    if action == "remove" {
      guard !busy, let target = args["seat"] as? String else { return }
      removal = RoomRemoval(room: room, seat: target)
      return
    }
    if ["reserve", "openSeats"].contains(action) && !RoomGovernance.allowsGuests(room["game"].text) {
      return
    }
    Task { await load(action, args) }
  }

  private func act(_ choice: String, _ text: String) {
    let ticket = room["prompt"]["ticket"].text
    guard !ticket.isEmpty else { return }
    send("act", ["ticket": ticket, "choice": choice, "text": text])
  }

  private func resetRoom() {
    revision += 1
    speech = ""
    closing = ""
    closingRoom = Field()
    removal = nil
    pickingSeat = nil
    disconnected = false
    room = Field()
    error = ""
  }

  private func enter(_ intent: RoomLoginIntent) {
    if account.signedIn {
      Task { await perform(intent) }
    } else {
      signIn.begin(intent)
    }
  }

  private func perform(_ intent: RoomLoginIntent) async {
    switch intent {
    case .join: showJoin = true
    case .create(let game, let size): await load("create", ["game": game, "size": size])
    }
  }

  private func leaveView() {
    resetRoom()
    if account.signedIn { send("index") }
  }

  var body: some View {
    hallView
      .background(Color(rgb: 0x050507).ignoresSafeArea())
      .arenaSwipeBack(enabled: id.isEmpty && !login, back)
      .navigationTitle(tr("房间大厅", "Rooms"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if !account.signedIn {
          ToolbarItem(placement: .topBarLeading) {
            Button(tr("登录 / 注册", "Sign in / Sign up")) { signIn.begin() }
              .accessibilityIdentifier("rooms-login")
          }
        }
      }
      .sheet(isPresented: $signIn.presented, onDismiss: { signInVisible = false }) {
        NavigationStack {
          MemberPanel(library: library)
            .arenaSwipeBack { signIn.presented = false }
            .toolbar {
              ToolbarItem(placement: .cancellationAction) {
                Button { signIn.presented = false } label: {
                  Image(systemName: "xmark")
                }.accessibilityLabel(tr("关闭", "Close")).accessibilityIdentifier("room-login-back")
              }
            }
        }
        .onAppear { signInVisible = true }
        .presentationBackground(Color.ink).tint(.ice)
      }
      .navigationDestination(
        isPresented: Binding(
          get: { !id.isEmpty },
          set: { if !$0 && !id.isEmpty { leaveView() } }
        )
      ) {
        RoomCommunity(room: room, busy: busy, error: error, siteOwner: account.isOwner, request: roomRequest, send: send) {
          activeRoomView
        }
          .id([account.ref, id, seat, room["match"].text].joined(separator: "/"))
          .safeAreaInset(edge: .top, spacing: 0) {
            if room["game"].text != "junqi" {
              LiveRoomCredits(meter: room["usageCredit"]) { send("claimCredits") }
            }
          }
          .toolbar(.hidden, for: .navigationBar, .tabBar)
          .confirmationDialog(
            ArenaCredits.ending(room, fallback: closePrompt),
            isPresented: closeDialog(inRoom: true), titleVisibility: .visible
          ) { closeButton(id) }
          .alert(
            tr("移出「\(removal?.name ?? "")」？", "Remove \(removal?.name ?? "")?"),
            isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }),
            presenting: removal
          ) { target in
            Button(tr("移出玩家", "Remove player"), role: .destructive) {
              guard !busy, let payload = target.confirmed(in: room) else {
                error = tr("座位已变化，请重新选择", "Seats changed. Select the player again.")
                return
              }
              Task { await load("remove", payload) }
            }
            Button(tr("取消", "Cancel"), role: .cancel) {}
          } message: { target in
            Text(tr("\(target.position) 座位将由 AI 接替。", "AI will take over \(gameText(target.position))."))
          }
          .onChange(of: room["ticket"].text) {
            if removal != nil { removal = nil }
          }
          // The hall disappears when this destination is pushed. Keep the
          // match poll on the visible screen so AI turns and refunds arrive.
          .task(id: account.ref + id + String(phase == .active)) {
            guard phase == .active, account.signedIn, !id.isEmpty else { return }
            while !Task.isCancelled && !id.isEmpty {
              await load("read", poll: true)
              let playing = ["mafia", "junqi"].contains(room["game"].text) && !waiting
              try? await Task.sleep(for: .seconds(playing ? 1 : 3))
            }
          }
      }
      .sheet(isPresented: $showWatch) {
        RoomWatch(name: account.profile["name"].text, request: roomRequest)
      }
      .sheet(isPresented: $showJoin) {
        JoinRoomSheet(defaultName: account.profile["name"].text, find: findRoom) { result in
          revision += 1
          error = ""
          disconnected = false
          speech = ""
          room = result
          showJoin = false
        }
      }
      .confirmationDialog(
        ArenaCredits.ending(closingRoom, fallback: closePrompt),
        isPresented: closeDialog(inRoom: false), titleVisibility: .visible
      ) { closeButton(closingRoom["id"].text) }
      .onChange(of: account.ref) { previous, current in
        signIn.accountChanged(from: previous, to: current)
        resetRoom()
        index = Field()
        showJoin = false
        showWatch = false
      }
      .task(id: account.ref + id + String(phase == .active) + String(login)) {
        guard phase == .active, account.signedIn, id.isEmpty, !login, !Task.isCancelled else { return }
        // Resume just once, after the login sheet has closed. A poll must
        // not supersede the first create request or interrupt its navigation.
        if let intent = signIn.resume() { await perform(intent) }
        while !Task.isCancelled && id.isEmpty {
          await load("index", poll: true)
          try? await Task.sleep(for: .seconds(10))
        }
      }
  }

  private var closePrompt: String {
    tr("解散后所有人都将退出房间", "Close the room for everyone?")
  }

  private func closeDialog(inRoom: Bool) -> Binding<Bool> {
    Binding(get: { !closing.isEmpty && inRoom == !id.isEmpty }, set: { if !$0 { closing = "" } })
  }

  private func closeButton(_ roomID: String) -> some View {
    Button(tr("解散房间", "Close room"), role: .destructive) {
      send("close", ["id": roomID, "closeVersion": closing])
    }
  }

  private var roomActions: some View {
    let layout = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 12))
    return layout {
      Button {
        enter(.join)
      } label: {
        Label(tr("加入房间", "Join room"), systemImage: "number")
          .foregroundStyle(Color.ink).frame(maxWidth: .infinity, minHeight: 52)
          .background(Color.ice, in: RoundedRectangle(cornerRadius: 15))
      }
      .accessibilityIdentifier("room-join")
      Button { showWatch = true } label: {
        Label(tr("观战", "Watch"), systemImage: "eye")
          .foregroundStyle(Color.ice).frame(maxWidth: .infinity, minHeight: 52)
          .background(Color.ice.opacity(0.12), in: RoundedRectangle(cornerRadius: 15))
      }
      .accessibilityIdentifier("room-watch")
    }.font(.headline).buttonStyle(.plain)
  }

  private var hallView: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        let featured = gameOptions.first { $0.id == preferredGame?.id }
        if let featured {
          gameCard(featured, player: nil)
        }
        roomActions

        if !error.isEmpty && id.isEmpty {
          Button {
            error = ""
            if disconnected { send("index") }
          } label: {
            Text(error + (disconnected ? tr(" · 重新加载", " · Reload") : ""))
              .font(.footnote)
              .foregroundStyle(.orange)
          }
          .buttonStyle(.plain)
        }

        if account.signedIn {
          RoomHistoryButton(library: library, game: .mafia)
        }

        if account.signedIn && !sortedRooms.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            Text(tr("我的房间", "My rooms"))
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(Color(rgb: 0xf5f5f7))

            VStack(spacing: 0) {
              ForEach(sortedRooms.indices, id: \.self) { i in
                roomRow(sortedRooms[i])
              }
            }
            .overlay(alignment: .top) {
              Rectangle().fill(.white.opacity(0.14)).frame(height: 1)
            }
          }
        }

        VStack(alignment: .leading, spacing: 10) {
          HStack {
            Text(featured == nil ? tr("新建房间", "Create a room") : tr("其他游戏", "Other games"))
              .font(.title3.bold())
              .foregroundStyle(Color(rgb: 0xf5f5f7))
            Spacer()
            let previousKeys = index["previous"].keys.filter { mayChoose($0) && games[$0].exists }
            if account.signedIn && !previousKeys.isEmpty {
              Button {
                showQuick.toggle()
              } label: {
                HStack(spacing: 5) {
                  Text(tr("按上局设置开局", "Last setup"))
                  Image(systemName: showQuick ? "chevron.up" : "chevron.down").font(.caption.bold())
                }.font(.subheadline.weight(.medium)).foregroundStyle(Color.ice)
                  .frame(minHeight: 44).contentShape(Rectangle())
              }
              .buttonStyle(.plain)
            }
          }

          if showQuick {
            let previousKeys = index["previous"].keys.filter { mayChoose($0) && games[$0].exists }
            if !previousKeys.isEmpty {
              ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                  ForEach(previousKeys, id: \.self) { key in
                    let n = index["previous"][key].int
                    Button {
                      send("quick", ["game": key, "size": n])
                    } label: {
                      HStack(spacing: 5) {
                        Text(gameText(games[key]["title"].text) + " · \(n) " + tr("人", "seats"))
                        Image(systemName: "arrow.right").font(.caption2)
                      }
                      .font(.system(size: 13, weight: .medium))
                      .foregroundStyle(Color(rgb: 0x80ddff))
                      .padding(.horizontal, 11)
                      .frame(minHeight: 34)
                      .background(Color(rgb: 0x77cfff).opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                      .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(rgb: 0x77cfff).opacity(0.26)))
                    }
                    .buttonStyle(.plain)
                  }
                }
              }
            }
          }

          LobbyMotion(name: "directory", enabled: id.isEmpty && !login && !showJoin && !showWatch) { player in
            VStack(spacing: 14) {
              ForEach(gameOptions.filter { $0.id != featured?.id }) { option in
                gameCard(option, player: player)
              }
              motoQuickCard
            }
          }
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 14)
      .padding(.bottom, 28)
      .frame(maxWidth: 640)
      .frame(maxWidth: .infinity)
    }
    .refreshable {
      if account.signedIn { await load("index") }
    }
    .overlay {
      if busy && id.isEmpty && !showJoin {
        ProgressView()
          .tint(.white)
          .padding(14)
          .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 12))
      }
    }
  }

  private func roomTime(_ value: Field) -> String {
    guard value.double > 0 else { return "—" }
    let date = Date(timeIntervalSince1970: value.double)
    let calendar = Calendar(identifier: .gregorian)
    let stamp = date.formatted(.verbatim(
      "\(month: .twoDigits)/\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits)",
      timeZone: .current, calendar: calendar))
    return calendar.isDate(date, equalTo: Date(), toGranularity: .year)
      ? stamp : "\(calendar.component(.year, from: date))/\(stamp)"
  }

  @ViewBuilder private func roomDates(_ r: Field) -> some View {
    Text(tr("创建 ", "Created ") + roomTime(r["createdAt"]))
    Text(tr("上局结束 ", "Last ended ") + roomTime(r["lastEndedAt"]))
  }

  private func roomRow(_ r: Field) -> some View {
    let phaseKey = r["phase"].text
    let isPaused = r["paused"].flag
    let statusColor: Color = {
      if isPaused { return Color.sand }
      if phaseKey == "lobby" { return Color(rgb: 0x80ddff) }
      if phaseKey == "playing" { return Color(rgb: 0x63ebbf) }
      return Color(rgb: 0xa8a8b4)
    }()
    let statusText: String = {
      if isPaused { return tr("暂停中", "Paused") }
      if phaseKey == "lobby" { return tr("选人中", "Lobby") }
      if phaseKey == "playing" { return tr("进行中", "Playing") }
      return tr("已结束", "Ended")
    }()
    let actionText = phaseKey == "playing" ? tr("返回对局", "Rejoin") : tr("返回房间", "Open")
    let hostName = r["hostName"].text
    let avatar = r["host"].flag && !r["hostAvatar"].exists
      ? account.profile["avatar"].text : r["hostAvatar"].text
    let hostLabel = hostName.isEmpty || hostName == "房主"
      ? tr("房主", "Host") : tr("房主 · \(hostName)", "Host · \(hostName)")

    return VStack(spacing: 0) {
      HStack(alignment: .center, spacing: 10) {
        Button {
          send("read", ["id": r["id"].text])
        } label: {
          VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 9) {
              if let gameKind = Game(rawValue: r["game"].text) {
                GameIcon(game: gameKind).padding(.top, 2)
              } else {
                Image(systemName: "person.2.fill").foregroundStyle(Color.ice).frame(width: 22, height: 22)
              }
              VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                  Text(gameText(r["title"].text))
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Color(rgb: 0xf5f5f7))
                  if RoomGovernance.allowsGuests(r["game"].text) {
                    Text(r["code"].text)
                      .font(.system(size: 11, design: .monospaced))
                      .foregroundStyle(Color(rgb: 0xa8a8b4))
                  }
                }
                HStack(spacing: 8) {
                  if avatar.isEmpty {
                    Image(systemName: "person.circle.fill").font(.system(size: 20))
                  } else {
                    PlayerFace(avatar: avatar, size: 22).accessibilityHidden(true)
                  }
                  Text(hostLabel).lineLimit(1).truncationMode(.tail)
                }
                .font(.system(size: 12))
                .foregroundStyle(Color(rgb: 0xd3d3db))
                HStack(spacing: 8) {
                  Text(tr("\(r["count"].int) 位真人 · \(r["size"].int) 席", "\(r["count"].int) human · \(r["size"].int) seats"))
                  HStack(spacing: 4) {
                    Circle().fill(statusColor).frame(width: 5, height: 5)
                    Text(statusText).foregroundStyle(statusColor)
                  }
                }
                .font(.system(size: 12))
                .foregroundStyle(Color(rgb: 0xa8a8b4))
              }
              Spacer(minLength: 4)
              VStack(alignment: .trailing, spacing: 8) {
                HStack(spacing: 3) {
                  Text(actionText)
                  Image(systemName: "arrow.right").font(.system(size: 11, weight: .semibold))
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color(rgb: 0x80ddff))

                if r["host"].flag {
                  Text(tr("解散房间", "Close room")).font(.system(size: 12)).hidden()
                }
              }
            }
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 14) { roomDates(r) }
              VStack(alignment: .leading, spacing: 3) { roomDates(r) }
            }
            .font(.system(size: 11).monospacedDigit())
            .foregroundStyle(Color(rgb: 0xa8a8b4))
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          .padding(.vertical, 10)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
      .overlay(alignment: .topTrailing) {
        if r["host"].flag {
          Button(tr("解散房间", "Close room")) {
            closingRoom = r
            closing = r["closeVersion"].text
          }
          .font(.system(size: 12))
          .foregroundStyle(Color(rgb: 0xefa19d))
          .padding(.top, 36)
        }
      }
      Rectangle().fill(.white.opacity(0.14)).frame(height: 1)
    }
  }

  private var motoQuickCard: some View {
    let accent = Color.sand
    let shape = RoundedRectangle(cornerRadius: 18)
    return Button {
      library.launch(.moto, practice: true)
    } label: {
      HStack(spacing: 0) {
        VStack(alignment: .leading, spacing: 10) {
          Text(Game.moto.title).font(.title3.bold())
            .foregroundStyle(.white).multilineTextAlignment(.leading)
          Label(tr("1–8 人即开即玩", "1–8 riders · Instant"), systemImage: "flag.checkered")
            .font(.subheadline.weight(.medium)).foregroundStyle(accent)
        }
        .fixedSize(horizontal: false, vertical: true).padding(.leading, 18).padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        if !typeSize.isAccessibilitySize {
          Color.clear.frame(maxWidth: .infinity)
        }
      }
      .frame(minHeight: 120)
      .background(alignment: .trailing) {
        if !typeSize.isAccessibilitySize {
          GeometryReader { proxy in
            Artwork(name: "stage-moto")
              .scaledToFill()
              .frame(width: proxy.size.width * 0.62, height: proxy.size.height)
              .clipped()
              .background(.black)
              .mask(LinearGradient(stops: [
                .init(color: .clear, location: 0), .init(color: .black, location: 0.32),
              ], startPoint: .leading, endPoint: .trailing))
              .frame(maxWidth: .infinity, alignment: .trailing)
          }
        }
      }
      .background(LinearGradient(colors: [accent.opacity(0.14), .black], startPoint: .topLeading, endPoint: .trailing))
      .clipShape(shape).overlay(shape.stroke(accent.opacity(0.28)))
      .contentShape(shape)
    }
    .buttonStyle(.plain).accessibilityIdentifier("play-moto-duel")
    .accessibilityHint(tr("直接开始真人 VS AI 竞速", "Start Player vs AI race"))
  }

  private func gameCard(_ option: RoomGameOption, player: AVPlayer?) -> some View {
    let game = Game(rawValue: option.id)
    let sizes = option.sizes.map(String.init).joined(separator: " / ") + tr(" 人", " players")
    let accent: Color = game == .mafia ? .sand : .ice
    let featured = preferredGame?.id == option.id
    let shape = RoundedRectangle(cornerRadius: 18)
    return Button {
      enter(.create(game: option.id, size: option.sizes.first ?? 4))
    } label: {
      HStack(spacing: 0) {
        VStack(alignment: .leading, spacing: 10) {
          Text(game?.title ?? gameText(option.title)).font(.title3.bold())
            .foregroundStyle(.white).multilineTextAlignment(.leading)
          if !option.sizes.isEmpty {
            Label(sizes, systemImage: "person.2.fill")
              .font(.subheadline.weight(.medium)).foregroundStyle(accent)
          }
          if featured {
            Label(tr("新建房间", "Create a room"), systemImage: "plus.circle.fill")
              .font(.subheadline.bold()).foregroundStyle(accent)
          }
        }
        .fixedSize(horizontal: false, vertical: true).padding(.leading, 18).padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        if !typeSize.isAccessibilitySize {
          Color.clear.frame(maxWidth: .infinity)
        }
      }
      .frame(minHeight: 120)
      .background(alignment: .trailing) {
        if !typeSize.isAccessibilitySize {
          GeometryReader { proxy in
            Group {
              if let game {
                LobbyArtwork(game: game, player: player, directory: true)
              } else {
                Artwork(name: "room-" + option.id)
              }
            }
            .frame(width: proxy.size.width * 0.62, height: proxy.size.height)
            .background(.black)
            .mask(LinearGradient(stops: [
              .init(color: .clear, location: 0), .init(color: .black, location: 0.32),
            ], startPoint: .leading, endPoint: .trailing))
            .frame(maxWidth: .infinity, alignment: .trailing)
          }
        }
      }
      .background(LinearGradient(colors: [accent.opacity(0.12), .black], startPoint: .topLeading, endPoint: .trailing))
      .clipShape(shape).overlay(shape.stroke(accent.opacity(featured ? 0.8 : 0.22)))
      .contentShape(shape)
    }
    .buttonStyle(.plain).accessibilityIdentifier("create-" + option.id)
    .accessibilityHint(account.signedIn ? tr("新建房间", "Create a room") : tr("登录后创建房间", "Sign in to create a room"))
  }

  @ViewBuilder private var activeRoomView: some View {
    if room["game"].text == "junqi" {
      ArmyRoom(
        room: room,
        busy: busy,
        error: error,
        disconnected: disconnected,
        onAction: { action, args in send(action, args) },
        onAct: { choice, text in act(choice, text) },
        onLeaveView: leaveView,
        onCloseRoom: { closing = room["closeVersion"].text },
        onRefresh: {
          error = ""
          if disconnected { send("read") }
        },
        onChat: { payload in
          var body: [String: Any] = ["action": "junqi_chat", "id": id]
          body.merge(payload) { _, new in new }
          _ = try await account.post("rooms", body)
          await load("read", poll: true)
        },
        siteOwner: account.isOwner, sound: library.sound, toggleSound: { library.sound.toggle() }
      )
      .id(id + seat + room["match"].text)
    } else if room["game"].text == "mafia" {
      CouncilRoom(
        room: CouncilScene.roomIdentities(room, profile: account.signedIn ? account.profile : Field()),
        busy: busy,
        error: error,
        disconnected: disconnected,
        onAction: { action, args in send(action, args) },
        onAct: { choice, text in act(choice, text) },
        onLeaveView: leaveView,
        onCloseRoom: { closing = room["closeVersion"].text },
        onRefresh: {
          error = ""
          if disconnected { send("read") }
        },
        soundOn: library.sound, toggleSound: { library.sound.toggle() }
      )
      .id(id + seat + room["match"].text)
    } else {
      genericRoomView.arenaSwipeBack(leaveView)
    }
  }

  private var genericRoomView: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        Button(action: leaveView) {
          Image(systemName: "chevron.left")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 34, height: 34)
            .background(.white.opacity(0.08), in: Circle())
            .overlay(Circle().stroke(.white.opacity(0.18)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("房间大厅", "Rooms"))

        Text(gameText(room["title"].text))
          .font(.system(size: 18, weight: .bold))
          .lineLimit(1)

        if RoomGovernance.allowsGuests(room["game"].text) && !room["code"].text.isEmpty {
          Button {
            UIPasteboard.general.string = room["code"].text
          } label: {
            Text(room["code"].text)
              .font(.system(size: 12, weight: .bold, design: .monospaced))
              .foregroundStyle(Color(rgb: 0xc4d5f2))
              .padding(.horizontal, 8)
              .padding(.vertical, 4)
              .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 7))
          }
          .buttonStyle(.plain)
        }

        Spacer()

        RoomPeopleButton()
        if host {
          Button(tr("解散房间", "Close room")) {
            closing = room["closeVersion"].text
          }
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(Color(rgb: 0xefa19d))
        } else if RoomGovernance(room: room).canLeave {
          Button(tr("离开房间", "Leave room")) {
            send("leave")
          }
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(Color(rgb: 0xa8a8b4))
        }
      }
      .padding(.horizontal, 14)
      .frame(height: 50)
      .background(Color(rgb: 0x0b0c12))
      .overlay(alignment: .bottom) {
        Rectangle().fill(.white.opacity(0.12)).frame(height: 1)
      }

      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if waiting {
            genericLobby
          } else {
            genericPlay
          }
        }
        .padding(16)
        .frame(maxWidth: 580)
        .frame(maxWidth: .infinity)
      }
      .refreshable { await load("read") }
    }
    .background(Color(rgb: 0x050507).ignoresSafeArea())
    .overlay {
      if busy {
        ProgressView()
          .tint(.white)
          .padding(14)
          .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 12))
      }
    }
    .sheet(
      item: Binding<GenericSeatPick?>(
        get: { pickingSeat.map(GenericSeatPick.init) },
        set: { pickingSeat = $0?.id }
      )
    ) { target in
      let sKey = target.id
      let label = gameText(room["seats"][sKey]["position"].text)
      RoomModelPickerSheet(
        title: tr("选择 \(label) 选手", "Choose \(label) model"),
        seat: sKey,
        seatLabel: label,
        currentModel: room["models"][sKey].text,
        options: roomModelOptions(room),
        canSwap: waiting && !room["paused"].flag,
        canApplyAll: waiting && !room["paused"].flag && room["models"].keys.count > 1,
        onPick: { modelKey, applyAll in
          send("model", ["seat": sKey, "model": modelKey, "all": applyAll])
        },
        onSwap: {
          send("swap", ["seat": sKey])
        },
        onInviteCode: RoomGovernance(room: room).canInviteByCode
          ? { send("reserve", ["seat": sKey, "byCode": true]) }
          : nil
      )
    }
    .safeAreaInset(edge: .bottom) {
      if !error.isEmpty {
        Button {
          error = ""
          if disconnected { send("read") }
        } label: {
          Text(error + (disconnected ? tr(" · 刷新", " · Refresh") : ""))
            .font(.footnote)
            .foregroundStyle(.orange)
            .padding(12)
            .plate(12)
        }
        .padding()
      }
    }
  }

  private var genericLobby: some View {
    let faces = RoomFaces(room["seats"])
    let keys = room["seats"].keys
    let sizes = room["sizes"].numbers.sorted()
    let openByCode = keys.filter { room["seats"][$0]["reserved"].flag && room["seats"][$0]["byCode"].flag }.count
    let freeSlots = keys.filter { !room["seats"][$0]["human"].flag || (room["seats"][$0]["reserved"].flag && room["seats"][$0]["byCode"].flag) }.count
    let humanWaiting = keys.contains { room["seats"][$0]["human"].flag && !room["seats"][$0]["ready"].flag }
    let pendingNonCode = keys.contains { room["seats"][$0]["reserved"].flag && !room["seats"][$0]["byCode"].flag }
    let canInvite = RoomGovernance(room: room).canInviteByCode
    let canFill = openByCode > 0 && room["canFill"].flag && keys.allSatisfy {
      !room["seats"][$0]["human"].flag || room["seats"][$0]["ready"].flag || room["seats"][$0]["byCode"].flag
    }

    return VStack(alignment: .leading, spacing: 12) {
      if room["game"].text == "mystery" {
        MysteryBooks(current: room["script"].text, canChoose: host) { book in
          send("script", ["script": book])
        }.disabled(busy)
      }
      if sizes.count > 1 && host {
        HStack(spacing: 4) {
          ForEach(sizes, id: \.self) { n in
            let selected = n == keys.count
            Button {
              send("size", ["size": n])
            } label: {
              Text("\(n)" + tr(" 人", " seats"))
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(selected ? Color(rgb: 0x80ddff) : Color(rgb: 0xa8a8b4))
                .frame(maxWidth: .infinity, minHeight: 34)
                .background(selected ? .white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 8))
            }
            .buttonStyle(.plain)
          }
        }
        .padding(3)
        .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
      }

      if canInvite && freeSlots > 0 {
        HStack {
          HStack(spacing: 8) {
            Text(tr("房号邀请", "Room code invites"))
              .font(.system(size: 13))
              .foregroundStyle(Color(rgb: 0xa8a8b4))
            Menu {
              ForEach(0...freeSlots, id: \.self) { count in
                Button(tr("\(count) 人", "\(count) seats")) {
                  send("openSeats", ["count": count])
                }
              }
            } label: {
              HStack(spacing: 4) {
                Text(tr("\(openByCode) 人", "\(openByCode) seats"))
                Image(systemName: "chevron.up.chevron.down").font(.caption2)
              }
              .font(.system(size: 13, weight: .semibold))
              .foregroundStyle(.white)
              .padding(.horizontal, 10)
              .padding(.vertical, 5)
              .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
              .overlay(RoundedRectangle(cornerRadius: 7).stroke(.white.opacity(0.18)))
            }
          }
          Spacer()
          if openByCode > 0 && !room["code"].text.isEmpty {
            Button(tr("复制房号", "Copy code")) {
              UIPasteboard.general.string = room["code"].text
            }
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Color(rgb: 0x80ddff))
          }
        }
      }

      VStack(spacing: 0) {
        ForEach(keys, id: \.self) { key in
          let player = room["seats"][key]
          HStack(spacing: 10) {
            VStack(spacing: 2) {
              Text(gameText(player["position"].text))
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Color(rgb: 0x80ddff))
              if key == seat {
                Text(tr("我", "Me"))
                  .font(.system(size: 11))
                  .foregroundStyle(Color(rgb: 0xa8a8b4))
              }
            }
            .frame(width: 42)

            let isAI = !player["human"].flag && !player["reserved"].flag
            let canPick = host && isAI && room["options"].keys.count > 1
            RoomSeatLabel(editable: canPick, pick: { pickingSeat = key }) {
              HStack(spacing: 10) {
                faces.face(key, size: 38)

                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 4) {
                    Text(player["reserved"].flag ? tr("真人", "Player") : player["name"].text)
                      .font(.system(size: 14, weight: .semibold))
                      .foregroundStyle(.white)
                      .lineLimit(1)
                    if canPick {
                      Image(systemName: "chevron.down")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Color(rgb: 0xa8a8b4))
                    }
                  }
                  Text(
                    player["reserved"].flag
                      ? (player["byCode"].flag ? tr("等待房号加入", "Waiting for code") : tr("等待好友加入", "Waiting for invite"))
                      : player["human"].flag
                        ? (player["host"].flag ? tr("房主", "Host") : player["ready"].flag ? tr("已准备", "Ready") : tr("未准备", "Not ready"))
                        : (player["detail"].text.isEmpty ? "AI" : player["detail"].text)
                  )
                  .font(.system(size: 12))
                  .foregroundStyle(player["ready"].flag && !player["host"].flag ? Color(rgb: 0x63ebbf) : Color(rgb: 0xa8a8b4))
                  .lineLimit(1)
                }
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(Rectangle())
            }

            if host {
              if player["reserved"].flag {
                Button(tr("换回 AI", "Set AI")) {
                  send("cancel_invite", ["seat": key])
                }
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Color(rgb: 0xa8a8b4))
              } else if !player["human"].flag && canInvite {
                Button(tr("开放座位", "Invite")) {
                  send("reserve", ["seat": key, "byCode": true])
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 9)
                .frame(minHeight: 30)
                .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.18)))
              } else if player["human"].flag && !player["host"].flag {
                Button(tr("移出", "Remove")) {
                  send("remove", ["seat": key])
                }
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Color(rgb: 0xefa19d))
              }
            }
          }
          .padding(.vertical, 10)
          .overlay(alignment: .top) {
            Rectangle().fill(.white.opacity(0.12)).frame(height: 1)
          }
        }
      }

      if room["game"].text == "mafia" {
        VStack(alignment: .leading, spacing: 4) {
          Toggle(
            tr("自由插话", "Free interruptions"),
            isOn: Binding(
              get: { room["free_interruption"].flag },
              set: { send("free_interruption", ["enabled": $0]) }
            )
          )
          .disabled(!host)
          Text(
            tr(
              "关闭时按顺序发言，AI 仍会旁听并更新判断",
              "When off, turns stay ordered and AI still listens and updates its assessment.")
          )
          .font(.caption)
          .foregroundStyle(Color.dim)
        }
        .padding(.vertical, 4)
      }

      if host {
        RoomStartButton(
          room: room,
          title: canFill
            ? tr("AI 补齐并开始", "Fill with AI & Start")
            : pendingNonCode
              ? tr("等待好友加入", "Waiting for friends")
              : humanWaiting
                ? tr("等待好友准备", "Waiting for ready")
                : tr("开始游戏", "Start game"),
          disabled: (humanWaiting && !canFill) || pendingNonCode
        ) {
          send("start", canFill ? ["fill": true] : [:])
        }
        .padding(.top, 8)
      } else {
        let ready = room["seats"][seat]["ready"].flag
        FlagGoldButton(title: ready ? tr("取消准备", "Unready") : tr("准备", "Ready")) {
          send("ready", ["ready": !ready])
        }
        .padding(.top, 8)
      }
    }
  }

  @ViewBuilder private var genericPlay: some View {
    let faces = RoomFaces(room["seats"])
    let prompt = room["prompt"]
    let state = room["state"]
    let key = room["game"].text
    let mystery = MysteryCase(room: room)
    let session = room["match"].text + "/" + seat

    if !state["result"].text.isEmpty && key != "mystery" {
      Text(gameText(state["result"].text)).font(.headline).bold()
    }
    if key == "tycoon" {
      BayRoom(room: room, busy: busy) { act($0, "") }.id(session)
    } else if key == "mystery" {
      MysteryHeader(game: mystery).id(session)
    }

    if room["paused"].flag {
      HStack {
        Text(room["pause_reason"].text.isEmpty ? tr("已暂停", "Paused") : room["pause_reason"].text)
        Spacer()
        if host { Button(tr("恢复", "Resume")) { send("resume") } }
      }
      .padding(12)
      .plate(12)
    } else if prompt.exists && key == "mystery" {
      MysteryActions(game: mystery, prompt: prompt, busy: busy, act: act)
        .id(session + "-" + prompt["ticket"].text)
    } else if prompt.exists && key != "tycoon" {
      Text(gameText(prompt["title"].text)).font(.headline)
      if !prompt["hint"].text.isEmpty {
        Text(gameText(prompt["hint"].text)).foregroundStyle(Color.dim)
      }
      if prompt["listenMs"].exists {
        let seconds = (prompt["listenMs"].int + 999) / 1000
        Text(tr("剩余 \(seconds) 秒", "\(seconds) s left")).font(.caption.monospacedDigit())
          .foregroundStyle(Color.sand)
      }
      RoomActionChoices(prompt: prompt, speech: $speech, busy: busy, act: act)
    }

    if key == "mystery" {
      MysteryRecords(game: mystery).id("records-" + session)
    } else {
      let entries = state["log"].rows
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
}

private struct GenericSeatPick: Identifiable {
  let id: String
}

struct RoomCodeRequest: Identifiable {
  static func valid(_ value: String) -> Bool {
    value.utf8.count == 6 && value.utf8.allSatisfy { (48...57).contains($0) }
  }

  let id = UUID()
  let code: String
  var offer: Field?
  var nickname = ""
  static func validNickname(_ value: String) -> Bool {
    let name = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return (1...12).contains(name.unicodeScalars.count)
      && name.range(of: #"^[\p{L}\p{N}_.· -]+$"#, options: .regularExpression) != nil
  }
  var joining: Bool { offer != nil }
  var payload: [String: String] {
    var body = ["action": joining ? "join" : "lookup", "code": code]
    if let offer {
      body["seat"] = offer["seat"].text
      body["offer"] = offer["offer"].text
      let name = nickname.trimmingCharacters(in: .whitespacesAndNewlines)
      if !name.isEmpty { body["name"] = name }
    }
    return body
  }
}

struct RoomCodeField: View {
  @Binding var code: String
  let focus: FocusState<Bool>.Binding
  let identifier: String

  var body: some View {
    let hint = tr("六位房间号", "6-digit room code")
    let active = focus.wrappedValue
    HStack(spacing: 10) {
      Image(systemName: "number").foregroundStyle(active ? Color.ice : Color.slate)
        .accessibilityHidden(true)
      TextField(hint, text: $code, prompt: Text(hint).foregroundStyle(Color.slate))
        .keyboardType(.numberPad).textContentType(.oneTimeCode).focused(focus)
        .font(.body.weight(.semibold).monospacedDigit())
        .accessibilityIdentifier(identifier)
      if !code.isEmpty {
        Button {
          code = ""
          focus.wrappedValue = true
        } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(Color.dim)
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(tr("清空房间号", "Clear room code"))
      }
    }
    .padding(.leading, 15).padding(.trailing, code.isEmpty ? 15 : 4)
    .frame(minHeight: 54).background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(active ? Color.ice : .white.opacity(0.14))
      .allowsHitTesting(false))
  }
}

struct JoinRoomSheet: View {
  var defaultName = ""
  let find: (RoomCodeRequest) async throws -> Field
  let enter: (Field) -> Void
  @State private var code = ""
  @State private var nickname = ""
  @State private var offers = Field()
  @State private var pending: RoomCodeRequest?
  @State private var failure = ""
  @State private var detent: PresentationDetent = .medium
  @FocusState private var editing: Bool
  @FocusState private var editingName: Bool
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  private var joining: Bool { pending?.joining == true }
  private var validName: Bool {
    RoomCodeRequest.validNickname(nickname) ||
      (nickname.isEmpty && defaultName.isEmpty && offers["nickname"].text.isEmpty)
  }

  private var input: Binding<String> {
    Binding(get: { code }, set: { value in
      let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !joining, trimmed != code else { return }
      code = trimmed
      nickname = ""
      pending = nil
      offers = Field()
      failure = trimmed.utf8.count > 6 || !trimmed.utf8.allSatisfy { (48...57).contains($0) }
        ? tr("房间号须为六位数字", "Enter exactly six digits") : ""
    })
  }

  private func perform(_ request: RoomCodeRequest) async {
    defer { if pending?.id == request.id { pending = nil } }
    do {
      let result = try await find(request)
      guard !Task.isCancelled, pending?.id == request.id else { return }
      if result["seats"].exists {
        enter(result)
      } else if !result["choices"].rows.isEmpty {
        offers = result
        if nickname.isEmpty {
          nickname = result["nickname"].text.isEmpty ? defaultName : result["nickname"].text
        }
        detent = .large
      } else {
        failure = tr("暂无开放座位", "No open seats")
      }
    } catch {
      guard !Task.isCancelled, pending?.id == request.id else { return }
      failure = error.localizedDescription
      if request.joining && (error as? MemberError)?.nicknameIssue == true {
        editingName = true
      } else {
        offers = Field()
      }
    }
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          RoomCodeField(code: input, focus: $editing, identifier: "join-code").disabled(joining)

          if !failure.isEmpty {
            Text(failure).font(.footnote).foregroundStyle(Color(rgb: 0xffa0a3))
          }
          if offers["choices"].exists {
            seats
          } else {
            Button {
              editing = false
              failure = ""
              pending = RoomCodeRequest(code: code)
            } label: {
              Group {
                if pending != nil { ProgressView().tint(.white) }
                else { Text(tr("查询房间", "Find room")) }
              }
            }
            .buttonStyle(FormSubmitStyle()).disabled(!RoomCodeRequest.valid(code) || pending != nil)
            .accessibilityIdentifier("join-lookup")
          }
        }.padding(20)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Color(rgb: 0x101116).ignoresSafeArea())
      .arenaSwipeBack(enabled: !joining) { dismiss() }
      .navigationTitle(tr("加入房间", "Join room"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("关闭", "Close")) { dismiss() }.disabled(joining)
        }
        ToolbarItem(placement: .keyboard) {
          Button(tr("完成", "Done")) { editing = false; editingName = false }
        }
      }
    }
    .interactiveDismissDisabled(joining)
    .presentationDetents([.medium, .large], selection: $detent)
    .preferredColorScheme(.dark)
    .task(id: pending?.id) { [request = pending] in
      if let request { await perform(request) }
    }
  }

  private var seats: some View {
    let choices = offers["choices"].rows
    let columns = typeSize.isAccessibilitySize || choices.count < 2 ? 1 : 2
    return VStack(alignment: .leading, spacing: 14) {
      Text(gameText(offers["title"].text) + " · " + offers["host"].text)
        .font(.headline).accessibilityAddTraits(.isHeader)
      HStack(spacing: 10) {
        Text(tr("本局昵称", "Nickname")).font(.subheadline).foregroundStyle(Color.slate)
        TextField(tr("输入昵称", "Nickname"), text: $nickname)
          .focused($editingName).textInputAutocapitalization(.never).autocorrectionDisabled()
          .submitLabel(.done).onSubmit { editingName = false }
          .accessibilityIdentifier("join-nickname")
          .onChange(of: nickname) { failure = "" }
        if !nickname.isEmpty {
          Button { nickname = ""; editingName = true } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Color.slate).frame(width: 40, height: 44)
          }.accessibilityLabel(tr("清空昵称", "Clear nickname"))
        }
      }.padding(.leading, 12).disabled(joining)
        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
      if !validName {
        Text(tr("昵称限 1 至 12 个字，可用中文、字母或数字", "Use 1–12 letters or digits"))
          .font(.footnote).foregroundStyle(.orange)
      }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: columns), spacing: 10) {
        ForEach(choices.indices, id: \.self) { i in
          let offer = choices[i]
          let position = gameText(offer["position"].text)
          let selected = pending?.offer?["seat"].text == offer["seat"].text
          Button {
            editing = false
            editingName = false
            failure = ""
            pending = RoomCodeRequest(code: code, offer: offer, nickname: nickname)
          } label: {
            HStack(spacing: 8) {
              Image(systemName: "chair.fill").foregroundStyle(Color.ice)
              Text(position).font(.body.weight(.semibold)).multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
              Spacer(minLength: 0)
              if selected {
                ProgressView()
              } else {
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(Color.slate)
              }
            }
            .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 52)
            .background(Color.ice.opacity(selected ? 0.18 : 0.07), in: RoundedRectangle(cornerRadius: 13))
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain).disabled(joining || !validName)
          .accessibilityLabel(tr("入座 ", "Take seat ") + position)
          .accessibilityIdentifier("join-seat-" + offer["seat"].text)
        }
      }
    }
  }
}
