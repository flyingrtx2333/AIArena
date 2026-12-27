import SpriteKit
import SwiftUI

struct PlayerScreen: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduce
  @State private var player: Playback
  @State private var scrubbing: Double?
  private enum Panel { case history, speed }
  @State private var panel: Panel?
  @State private var resume = false
  @State private var follow = false
  @State private var expand = false
  @State private var selection: String?
  private var match: Match { player.match }
  private var library: Library { player.library }

  init(route: Route, library: Library) {
    _player = State(initialValue: Playback(route: route, library: library))
  }

  var body: some View {
    GeometryReader { geo in
      let wide = geo.size.width > geo.size.height
      let immersive = wide || expand
      let available = max(1, geo.size.width - (wide ? 8 : 32))
      let boardHeight =
        immersive
        ? max(100, geo.size.height - (expand ? 0 : 134)) : available * 860 / 1260
      VStack(spacing: 0) {
        if !expand { bar.frame(height: 44) }
        // Keep a single SpriteView alive across rotations. Moving a scene between
        // two views can cause the outgoing view to detach the incoming renderer.
        ScrollView {
          VStack(spacing: immersive ? 0 : 14) {
            if !immersive {
              HStack {
                Text(tr("钢铁防线", "TANK ARENA")).font(.title3.weight(.heavy))
                Spacer()
                Text(
                  tr(
                    "回合 \(player.turn) / \(match.latest)", "Round \(player.turn) / \(match.latest)")
                )
                .mono(14).foregroundStyle(Color.ice).accessibilityIdentifier("round")
              }
            }
            battlefield.frame(width: available, height: boardHeight)
              .overlay(alignment: .topTrailing) {
                if expand {
                  Button {
                    expand = false
                  } label: {
                    Image(systemName: "arrow.down.right.and.arrow.up.left")
                      .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
                  }.accessibilityLabel(tr("退出全屏", "Exit full screen")).accessibilityIdentifier(
                    "shrink")
                }
              }
            if !expand { controls }
            if !immersive {
              highlights
              seats
            }
          }
          .padding(.top, immersive ? 0 : 8)
          .padding(.bottom, immersive ? 0 : 32)
        }.scrollDisabled(immersive)
      }.padding(.horizontal, wide ? 4 : 16)
    }
    .background(Color.ink.ignoresSafeArea())
    .arenaDialog(presented: panel != nil || player.readError != nil) {
      if panel == .history {
        HistoryDialog(
          game: .tank, library: library, current: Replay(match),
          live: player.live, close: closePanel
        ) { row in
          panel = nil
          if row.id == match.key {
            player.seek(0, play: true)
          } else {
            player.close()
            library.openHistory(row)
          }
        }
      } else if let error = player.readError {
        RecoveryDialog(
          title: error,
          close: {
            player.close()
            library.route = nil
          }, retry: player.retry)
      } else {
        SpeedDialog(
          rates: [0.5, 1, 1.5, 2], rate: player.rate, close: closePanel, choose: player.setRate)
      }
    }
    .preferredColorScheme(.dark)
    .tint(.ice)
    .onAppear {
      player.reduced = reduce
      player.begin()
    }
    .onDisappear { player.close() }
    .task(id: phase) { if phase == .active { await player.watch() } }
    .task { await player.indexHighlights() }
    .onChange(of: phase) { old, new in
      if old == .active {
        resume = false
        player.background()
      }
      if new == .active { player.foreground() }
    }
    .onChange(of: library.sound) { _, on in player.scene.audio(on) }
    .onChange(of: reduce) { _, on in player.reduced = on }
  }

  private func show(_ next: Panel) {
    resume = player.playing
    follow = player.following
    if resume { player.pause() }
    panel = next
  }
  private func closePanel() {
    panel = nil
    guard resume, !player.playing, phase == .active else { return }
    if follow && player.live { player.follow() } else if !player.atEnd { player.toggle() }
  }

  private var bar: some View {
    HStack(spacing: 0) {
      Button {
        player.close()
        library.route = nil
      } label: {
        Image(systemName: "chevron.down").frame(width: 44, height: 44)
      }.accessibilityIdentifier("close").accessibilityLabel(tr("返回", "Close"))
      Text("#\(match.id)").mono(17)
      if player.following { Text(" LIVE").mono().foregroundStyle(.red) }
      if library.offline && !ArenaAPI.isLocal(match) {
        Image(systemName: "wifi.slash").foregroundStyle(.orange)
      }
      Spacer()
      Button {
        library.sound.toggle()
      } label: {
        Image(systemName: library.sound ? "speaker.wave.2.fill" : "speaker.slash.fill").frame(
          width: 44, height: 44)
      }.accessibilityLabel(tr("音效", "Sound"))
      StageButton("clock.arrow.circlepath", tr("历史对局", "Match history")) { show(.history) }
        .accessibilityIdentifier("stage-history")
      Bookmark(library: library, match: match)
      ShareLink(
        item: match.link(turn: player.turn),
        subject: Text(tr("钢铁防线", "Tank Arena") + " #\(match.id)")
      ) {
        Image(systemName: "square.and.arrow.up").frame(width: 44, height: 44)
      }.accessibilityLabel(tr("分享当前回合", "Share this round")).accessibilityIdentifier("share")
    }.font(.headline).foregroundStyle(.white)
  }

  private var battlefield: some View {
    ZStack {
      SpriteView(
        scene: player.scene,
        isPaused: phase != .active,
        preferredFramesPerSecond: !player.playing && player.finishedTurn ? 15 : (reduce ? 30 : 60)
      )
      .clipShape(RoundedRectangle(cornerRadius: 15))
      .accessibilityLabel(tr("坦克战场", "Battlefield"))
      if player.loading && player.frame == nil {
        ProgressView()
      } else if player.atEnd {
        let champ = player.finalSeat ?? ""
        let result = champ.isEmpty ? tr("平局", "Draw") : match.label(champ) + tr(" 胜出", " wins")
        Label(result, systemImage: "trophy.fill").font(.headline.bold())
          .foregroundStyle(Color.ink).padding(.horizontal, 16).padding(.vertical, 10)
          .background(Color.ice, in: Capsule()).shadow(radius: 8)
          .accessibilityIdentifier("outcome")
          .allowsHitTesting(false)
      }
    }
  }

  private func control(_ icon: String, _ name: String, _ id: String, action: @escaping () -> Void)
    -> some View
  {
    Button(action: action) {
      Image(systemName: icon).font(.system(size: 18, weight: .bold)).frame(width: 44, height: 44)
    }.accessibilityLabel(name).accessibilityIdentifier(id)
  }

  private var controls: some View {
    VStack(spacing: 1) {
      HStack(spacing: 8) {
        Text("\(Int(scrubbing ?? Double(player.turn)))").mono(13).frame(minWidth: 20)
        Slider(
          value: Binding(get: { scrubbing ?? Double(player.turn) }, set: { scrubbing = $0 }),
          in: 0...Double(max(1, match.latest)), step: 1
        ) { editing in
          if editing {
            player.pause()
          } else if let value = scrubbing {
            player.seek(Int(value))
            scrubbing = nil
          }
        }.accessibilityLabel(tr("回合进度", "Round position")).disabled(match.latest == 0)
        Text("\(match.latest)").mono(13).foregroundStyle(Color.dim)
      }
      HStack(spacing: 3) {
        Button {
          show(.speed)
        } label: {
          Text("\(player.rate.formatted())×").mono(16).frame(width: 50, height: 44)
        }.accessibilityIdentifier("stage-speed")
        Spacer()
        control("backward.end.fill", tr("上回合", "Previous"), "previous") {
          player.seek(player.turn - 1)
        }
        .disabled(player.turn == 0)
        Button {
          player.toggle()
        } label: {
          Image(
            systemName: player.playing
              ? "pause.fill" : player.atEnd ? "arrow.counterclockwise" : "play.fill"
          )
          .font(.title3.bold()).foregroundStyle(Color.ink)
          .frame(width: 51, height: 51).background(Color.ice, in: Circle())
        }.accessibilityIdentifier("play").accessibilityLabel(
          player.playing ? tr("暂停", "Pause") : tr("播放", "Play")
        )
        .padding(.horizontal, 8)
        control("forward.end.fill", tr("下回合", "Next"), "next") { player.seek(player.turn + 1) }
          .disabled(player.turn >= match.latest)
        Spacer()
        control("arrow.up.left.and.arrow.down.right", tr("全屏", "Full screen"), "expand") {
          expand = true
        }
      }.foregroundStyle(.white)
    }
  }

  @ViewBuilder private var highlights: some View {
    if player.live && !player.following {
      Button {
        player.follow()
      } label: {
        Label(tr("回到直播", "Go live"), systemImage: "dot.radiowaves.left.and.right").frame(
          maxWidth: .infinity)
      }.buttonStyle(.bordered)
    } else if match.done {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          Button {
            player.seek(0, play: true)
          } label: {
            Label(tr("从头看", "Restart"), systemImage: "backward.frame.fill")
          }
          ForEach(player.killTurns.sorted(), id: \.self) { turn in
            Button {
              player.seek(max(0, turn - 1), play: true)
            } label: {
              Label(
                turn == match.latest ? tr("决胜回合", "Final hit") : tr("击毁 · \(turn)", "KO · \(turn)"),
                systemImage: "scope")
            }.accessibilityIdentifier("kill-\(turn)")
          }
        }.buttonStyle(.bordered).buttonBorderShape(.capsule).font(.subheadline.bold())
      }
    }
  }

  private var seats: some View {
    VStack(spacing: 10) {
      ForEach(match.seats, id: \.self) { seat in
        let t = player.frame?.state.tanks[seat]
        let dead =
          t?.alive == false
          && (player.finishedTurn
            || player.frame?.kills.contains(where: { $0.seat == seat }) != true)
        let pose = dead ? 5 : player.finalSeat == seat ? 2 : t?.fired == true ? 3 : 0
        Button {
          selection = selection == seat ? nil : seat
        } label: {
          HStack(spacing: 11) {
            Face(match: match, seat: seat, size: 48, pose: pose)
            VStack(alignment: .leading, spacing: 5) {
              HStack {
                Text(seat).mono(15).foregroundStyle(Color.seat(seat))
                Text(match.label(seat)).font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(
                  0.7)
                Spacer()
                if dead {
                  Text(tr("已出局", "Out")).font(.caption).foregroundStyle(Color.dim)
                } else if player.finishedTurn, let n = t?.kills, n > 0 {
                  Text("×\(n)").mono().foregroundStyle(.orange)
                }
              }
              let plan = t?.plan ?? ""
              let line = t?.radio ?? ""
              Text(line.isEmpty ? (plan.isEmpty ? tr("就位", "Ready") : plan) : line)
                .font(.footnote).foregroundStyle(Color.dim).lineLimit(selection == seat ? nil : 2)
                .multilineTextAlignment(.leading)
              if selection == seat {
                if !line.isEmpty { Text(plan).font(.caption).foregroundStyle(Color.ice) }
                Text(match.model(seat).components(separatedBy: "|").last ?? seat)
                  .font(.caption.monospaced()).foregroundStyle(Color.dim)
              }
            }
          }.padding(13).plate(16)
        }.buttonStyle(.plain)
      }
    }
  }
}
