import SwiftUI

struct RoomPlayback: View {
  let account: PlayerAccount
  let member: String
  let replay: RoomReplay
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduce
  @State private var frame = Field()
  @State private var failure = ""
  @State private var target: Int?
  @State private var seek: Double?
  @State private var playing = false
  @State private var attempt = 0
  @State private var flags = FlagDirector()
  @State private var council = CouncilDirector()
  @State private var inspect: String?
  @FocusState private var composing: Bool

  private var turn: Int { target ?? replay.first }
  private var loaded: Bool { frame.exists && frame["state"]["turn"].int == turn }
  private var state: Field { frame["state"] }
  private var seats: Field { replay.seats }
  private var army: Bool { replay.game == .junqi }

  private func fetch(_ requested: Int) async {
    guard account.ref == member else { return }
    failure = ""
    do {
      let next = try await account.roomFrame(replay, turn: requested, member: member)
      guard !Task.isCancelled, requested == turn, member == account.ref else { return }
      let nextState = next["state"]
      let adjacent = frame.exists && requested > replay.first && state["turn"].int == requested - 1
      let animate = adjacent && !reduce && phase == .active
      if army {
        flags.load(adjacent ? state : Field(), nextState, animate: animate)
      } else {
        let log = nextState["log"].rows
        let day = max(1, nextState["day"].int)
        var beats = log.enumerated().compactMap { index, row -> CouncilBeat? in
          guard row["turn"].int == requested else { return nil }
          return CouncilBeat.live(from: row, day: day, seats: seats.keys, cutoff: index + 1)
        }
        if !nextState["result"].text.isEmpty {
          beats.append(CouncilBeat(.finish, "终局", day: day, text: nextState["reason"].text,
            outcome: nextState["result"].text, cutoff: log.count))
        } else if beats.isEmpty {
          beats.append(CouncilBeat(.phase, nextState["label"].text, day: day,
            night: nextState["phase"].text == "night", cutoff: log.count))
        }
        council.playLive(beats, still: !animate)
      }
      frame = next
      if requested == replay.last { playing = false }
    } catch {
      guard !Task.isCancelled, requested == turn else { return }
      playing = false
      frame = Field()
      failure = error.localizedDescription
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      if !failure.isEmpty {
        Spacer()
        Text(failure).foregroundStyle(.orange)
        Button(tr("重试", "Retry")) { attempt += 1 }.buttonStyle(.bordered)
        Spacer()
      } else if frame.exists && member == account.ref {
        GeometryReader { geo in
          let wide = geo.size.width > geo.size.height
          let layout = wide ? AnyLayout(HStackLayout(spacing: 4)) : AnyLayout(VStackLayout(spacing: 4))
          let size = min(geo.size.width * (wide ? 0.54 : 1), geo.size.height * (wide ? 1 : 0.71))
          let faces = RoomFaces(seats)
          if army {
            layout {
              board(size: size, faces: faces)
              ArmyHistory(state: state.adding(["chat": frame["chat"]]), seats: seats, seat: "", faces: faces,
                short: false, canChat: false, markGame: "", composing: $composing,
                onChat: nil, piece: .constant(nil), replay: true).padding(.horizontal, 10)
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
          } else {
            let room = frame.adding(["seats": seats, "me": Field(replay.me)])
            let scene = CouncilScene(room: room, director: council, faces: faces)
            layout {
              CouncilStage(scene: scene, director: council, auto: false, reduce: reduce,
                           playing: phase == .active) { seat in
                playing = false
                inspect = seat
              }.frame(width: wide ? size : geo.size.width, height: wide ? size : size * 0.86).clipped()
              journal(scene)
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
              .overlay {
                if let inspect {
                  CouncilDetail(scene: scene, seat: inspect) { self.inspect = nil }
                }
              }
          }
        }.overlay { if !loaded { ProgressView().padding().background(.thinMaterial, in: Circle()) } }
        if !state["result"].text.isEmpty {
          Text(gameText(state["result"].text)).font(.subheadline.bold()).foregroundStyle(Color.sand)
        }
      } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
      if inspect == nil && replay.last > replay.first { controls }
    }
    .background(Color(rgb: 0x0b0e19))
    .navigationTitle(replay.game.title + " #\(-replay.number)").navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let source = RoomUsageSource(game: replay.game, replay: replay.number) {
        NavigationLink {
          RoomUsage(source: source, siteOwner: account.isOwner) { body in
            guard account.ref == member else { throw CancellationError() }
            let result = try await account.post("rooms", body)
            guard account.ref == member else { throw CancellationError() }
            return result
          }
        } label: {
          Label(tr("AI 用量", "AI usage"), systemImage: "chart.bar")
        }.accessibilityIdentifier("replay-usage")
      }
    }
    .task(id: "\(turn)-\(attempt)") { if !loaded { await fetch(turn) } }
    .task(id: "\(loaded)-\(turn)-\(phase == .active)") {
      guard loaded, phase == .active else { return }
      await GameFrameClock.run(while: { !finishedAnimation }, reduced: { reduce }) { elapsed in
        if army { _ = flags.advance(min(0.08, elapsed) * 1.35) }
        else { _ = council.advance(seconds: min(0.09, elapsed)) }
      }
    }
    .task(id: "\(turn)-\(playing)-\(loaded)-\(finishedAnimation)") {
      guard playing, loaded, finishedAnimation, phase == .active, turn < replay.last else { return }
      do { try await Task.sleep(for: .seconds(army ? 0.65 : 1.8)) } catch { return }
      if !Task.isCancelled && playing && loaded && phase == .active && turn < replay.last { target = turn + 1 }
    }
    .onDisappear { playing = false }
    .onChange(of: phase) { if phase != .active { playing = false } }
  }

  private var finishedAnimation: Bool {
    army ? flags.complete : council.stillFrame || council.complete
  }

  private var controls: some View {
    VStack(spacing: 0) {
      Slider(value: Binding(get: { seek ?? Double(turn) }, set: { seek = $0 }),
        in: Double(replay.first)...Double(replay.last), step: 1) { editing in
          playing = false
          if !editing, let seek {
            target = Int(seek.rounded())
            self.seek = nil
          }
        }.accessibilityLabel(tr("回放进度", "Replay position"))
      HStack(spacing: 12) {
        Text("\(seek.map { Int($0.rounded()) } ?? turn) / \(replay.last)")
          .font(.subheadline.monospacedDigit()).accessibilityIdentifier("room-position")
        Spacer()
        Button {
          playing = false
          target = max(replay.first, turn - 1)
        } label: { Image(systemName: "backward.end.fill").frame(width: 44, height: 44) }
          .disabled(turn <= replay.first).accessibilityLabel(tr("上一步", "Previous"))
          .accessibilityIdentifier("room-previous")
        Button {
          if turn == replay.last { target = replay.first }
          playing.toggle()
        } label: {
          Image(systemName: playing ? "pause.fill" : "play.fill").frame(width: 44, height: 44)
        }.disabled(!loaded).accessibilityIdentifier("room-play")
          .accessibilityLabel(playing ? tr("暂停", "Pause") : tr("播放", "Play"))
        Button {
          playing = false
          target = min(replay.last, turn + 1)
        } label: { Image(systemName: "forward.end.fill").frame(width: 44, height: 44) }
          .disabled(turn >= replay.last).accessibilityLabel(tr("下一步", "Next"))
          .accessibilityIdentifier("room-next")
      }
    }.padding(.horizontal, 16).tint(Color.sand)
  }

  private func board(size: CGFloat, faces: RoomFaces) -> some View {
    let shown = flags.state
    let move = shown["log"][0]
    return ZStack {
      FlagSurface()
      FlagPieces(stage: flags, board: shown["board"].strings, selection: nil, targets: [], marks: [],
        isPlan: false, force: false, traced: flags.landed ? FlagRoute(move["path"].numbers) : nil,
        traceSeat: move["seat"].text)
      ForEach(seats.keys, id: \.self) { side in
        FlagRoomCommander(seat: side, seatInfo: seats[side], playerState: shown["players"][side],
          portrait: faces.portraits[side] ?? "", size: size,
          isActive: shown["active"].text == side && shown["result"].text.isEmpty, isWaiting: false,
          relation: gameText(FlagMap.names[side] ?? side), won: shown["winner"].text.split(separator: ",").contains(Substring(side)))
      }
      FlagEffects(stage: flags)
    }.frame(width: size, height: size)
  }

  private func journal(_ scene: CouncilScene) -> some View {
    let discussion = state["discussion"].rows
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 10) {
        if !discussion.isEmpty {
          Text(tr("赛后讨论", "Discussion")).font(.headline)
          ForEach(discussion.indices, id: \.self) { i in
            DiscussionEntry(row: discussion[i], name: scene.name)
          }
        }
        ForEach(scene.lines.indices.reversed(), id: \.self) { i in
          CouncilView.entry(scene.lines[i], scene)
        }
      }.padding(14)
    }.id(state["turn"].int)
  }
}
