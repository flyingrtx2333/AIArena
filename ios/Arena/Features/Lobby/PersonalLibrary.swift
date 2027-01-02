import SwiftUI

struct PersonalLibrary: View {
  @Bindable var library: Library
  let compact: Bool
  let openMember: () -> Void
  let openRooms: () -> Void
  let clearHistory: () -> Void
  let browse: () -> Void
  @State private var savedOnly = true
  @State private var feedback = false
  @Namespace private var selection
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let saved = library.saved(true)
    let history = library.saved(false)
    let rows = savedOnly ? saved : history
    HStack {
      Text(tr("我的", "My library")).font(.title.bold()).accessibilityAddTraits(.isHeader)
      Spacer()
      Toggle(isOn: $library.sound) {
        Label(tr("游戏音效", "Game sounds"),
          systemImage: library.sound ? "speaker.wave.2.fill" : "speaker.slash.fill")
          .font(.subheadline.weight(.medium))
          .frame(minHeight: 44)
      }
      .toggleStyle(.button).buttonStyle(.plain)
      .foregroundStyle(library.sound ? Color.ice : .dim)
      .accessibilityIdentifier("library-sound")
    }
    MemberCard(account: library.account, action: openMember)
    VStack(spacing: 0) {
      Button { library.notices.center = true } label: {
        HStack(spacing: 12) {
          Image(systemName: "megaphone.fill").foregroundStyle(Color.ice)
            .frame(width: 24, height: 36)
          Text(tr("公告中心", "Notices")).font(.headline)
          Spacer()
          Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.dim)
        }.frame(minHeight: 52).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityIdentifier("notices")
      Divider().padding(.leading, 36)
      Button(action: openRooms) {
        HStack(spacing: 12) {
          Image(systemName: "person.2.fill").foregroundStyle(Color.ice)
            .frame(width: 24, height: 36)
          Text(tr("真人房间", "Player rooms")).font(.headline)
          Spacer(minLength: 0)
          Text(tr("创建 / 加入", "Create / Join")).font(.subheadline).foregroundStyle(Color.dim)
          Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.dim)
        }.frame(minHeight: 48).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityIdentifier("rooms")
      Divider().padding(.leading, 36)
      Button { feedback = true } label: {
        HStack(spacing: 12) {
          Image(systemName: "bubble.left.and.text.bubble.right").foregroundStyle(Color.ice)
            .frame(width: 24, height: 36)
          Text(tr("软件反馈", "App feedback")).font(.headline)
          Spacer()
          Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(Color.dim)
        }.frame(minHeight: 48).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityIdentifier("library-feedback")
    }.padding(.horizontal, 16).padding(.vertical, 4).arenaSurface()
      .sheet(isPresented: $feedback) { SoftwareFeedback(account: library.account) }

    VStack(spacing: 0) {
      HStack(spacing: 20) {
        tab(true, count: saved.count)
        tab(false, count: history.count)
        Spacer(minLength: 0)
        if !savedOnly && !history.isEmpty {
          Button(role: .destructive, action: clearHistory) {
            Image(systemName: "trash").font(.subheadline).foregroundStyle(Color.dim)
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityLabel(tr("清空观看记录", "Clear history"))
        }
      }.animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: savedOnly)
      Divider()
      if rows.isEmpty {
        empty
      } else {
        LazyVStack(spacing: 0) {
          ForEach(rows, id: \.key) { row in
            if let game = row.kind {
              LibraryReplay(library: library, game: game, replay: row)
              Divider()
            }
          }
        }
      }
    }
    HStack(spacing: 18) {
      Link(tr("隐私政策", "Privacy"), destination: Hub.origin.appendingPathComponent("ios/privacy"))
        .frame(minHeight: 44)
      Circle().fill(.secondary).frame(width: 3, height: 3)
      Link(tr("使用帮助", "Support"), destination: Hub.origin.appendingPathComponent("ios/support"))
        .frame(minHeight: 44)
    }.font(.footnote).tint(.dim).foregroundStyle(Color.dim).frame(maxWidth: .infinity)
  }

  private func tab(_ saved: Bool, count: Int) -> some View {
    let label = saved ? tr("收藏", "Saved") : tr("观看记录", "History")
    let active = savedOnly == saved
    return Button {
      savedOnly = saved
    } label: {
      HStack(spacing: 6) {
        Text(label).font(.headline)
        Text(count, format: .number).font(.subheadline.monospacedDigit())
          .foregroundStyle(active ? Color.ice : Color.dim)
      }
      .foregroundStyle(active ? Color.white : .dim)
      .frame(minHeight: 46).contentShape(Rectangle())
      .overlay(alignment: .bottomLeading) {
        if active {
          Capsule().fill(Color.ice).frame(width: 28, height: 3)
            .matchedGeometryEffect(id: "selected", in: selection)
        }
      }
    }.buttonStyle(.plain).accessibilityLabel(label).accessibilityValue(String(count))
      .accessibilityAddTraits(active ? .isSelected : [])
  }

  @ViewBuilder private var empty: some View {
    if compact {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 18) {
          emptyArtwork.scaleEffect(0.53).frame(width: 120, height: 64)
          emptyActions.fixedSize(horizontal: true, vertical: false)
        }
        emptyActions
      }.padding(.vertical, 24).frame(maxWidth: .infinity)
    } else {
      VStack(spacing: 16) {
        emptyArtwork
        emptyActions
      }.padding(.vertical, 34).frame(maxWidth: .infinity)
    }
  }

  private var emptyArtwork: some View {
    ZStack {
      ForEach(-1...1, id: \.self) { i in
        let game: Game = i == 0 ? (savedOnly ? .mafia : .tetris) : (i < 0 ? .tank : .junqi)
        Artwork(name: "stage-" + game.id).scaledToFill()
          .frame(width: 102, height: 68).clipped()
          .background(Color.black).clipShape(RoundedRectangle(cornerRadius: 10))
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(.white.opacity(0.24)))
          .rotationEffect(.degrees(Double(i) * 12))
          .offset(x: CGFloat(i) * 54, y: i == 0 ? -5 : 5)
          .opacity(i == 0 ? 1 : 0.65).zIndex(i == 0 ? 1 : 0)
      }
      Image(systemName: savedOnly ? "bookmark.fill" : "clock.arrow.circlepath")
        .font(.callout.bold()).foregroundStyle(.black).frame(width: 34, height: 34)
        .background(Color.ice, in: Circle()).overlay(Circle().stroke(.black, lineWidth: 3))
        .offset(y: 30).zIndex(2)
    }.frame(height: 104).accessibilityHidden(true)
  }

  private var emptyActions: some View {
    VStack(spacing: compact ? 10 : 16) {
      Text(savedOnly ? tr("暂无收藏", "No bookmarks") : tr("暂无观看记录", "No history"))
        .font(.headline)
      Button(action: browse) {
        Label(tr("浏览回放", "Browse replays"), systemImage: "play.fill")
          .font(.subheadline.bold()).padding(.horizontal, 20).frame(minHeight: 44)
          .background(Color.ice.opacity(0.12), in: Capsule())
      }.accessibilityIdentifier("library-browse")
    }
  }
}

private struct LibraryReplay: View {
  let library: Library
  let game: Game
  let replay: Replay
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let marked = library.bookmarks.contains(replay.key)
    let position = library.resume(replay)
    let live = game == .tank && library.liveID == replay.id
    let needsNetwork = game == .tank && library.offline
      && !ArenaAPI.samples.contains(where: { $0.key == replay.key })
    HStack(spacing: 4) {
      Button {
        library.launch(game, replay: replay)
      } label: {
        HStack(spacing: 12) {
          if !typeSize.isAccessibilitySize {
            Artwork(name: "stage-" + game.id).frame(width: 104, height: 68)
              .background(Color.panel)
              .overlay(alignment: .bottom) {
                // Mafia uses dialogue nodes, not the phase count in replay.turns.
                if !live && game != .mafia && position > 0 {
                  ProgressView(value: Double(position), total: Double(replay.turns))
                    .padding(.horizontal, 7).padding(.bottom, 5).accessibilityHidden(true)
                }
              }
              .clipShape(RoundedRectangle(cornerRadius: 10))
              .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.hairline))
          }
          VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
              Text(game.title).font(.headline)
              Text("#\(replay.id)").font(.caption.monospacedDigit()).foregroundStyle(Color.dim)
              if game == .tank, let match = library.matches.first(where: { $0.key == replay.key }),
                ArenaAPI.isLocal(match)
              {
                Image(systemName: "arrow.down.circle.fill").font(.caption).foregroundStyle(Color.ice)
                  .accessibilityLabel(tr("可离线观看", "Available offline"))
              }
            }
            if !replay.players.isEmpty {
              Text(replay.players.map(Hub.label).joined(separator: " · "))
                .font(.caption).foregroundStyle(Color.dim).lineLimit(2)
            }
            HStack(spacing: 6) {
              if needsNetwork {
                Label(tr("需联网", "Online only"), systemImage: "wifi.slash").foregroundStyle(Color.dim)
              } else if live {
                Text(tr("直播", "Live")).foregroundStyle(.green)
              } else if library.historyState(replay) == "paused" {
                Label(tr("已暂停", "Paused"), systemImage: "pause.circle")
              } else if library.completed(replay) {
                Label(tr("已看完", "Finished"), systemImage: "checkmark.circle")
              } else if position > 0 {
                Image(systemName: "play.fill").font(.caption2)
                Text(game == .mafia ? tr("节点 \(position)", "Node \(position)") : "\(position) / \(replay.turns) \(game.unit)")
              } else {
                Text("\(replay.turns) \(game.unit)")
              }
              Text(Date(timeIntervalSince1970: TimeInterval(replay.created)),
                format: .dateTime.month(.twoDigits).day(.twoDigits)).foregroundStyle(Color.dim)
            }.font(.caption.monospacedDigit()).foregroundStyle(Color.ice)
          }
          Spacer(minLength: 0)
        }.contentShape(Rectangle())
      }.accessibilityIdentifier("replay-\(game.id)-\(replay.id)")
      Button {
        library.toggle(replay)
      } label: {
        Image(systemName: marked ? "bookmark.fill" : "bookmark")
          .foregroundStyle(marked ? Color.ice : .dim).frame(width: 44, height: 44)
          .contentShape(Rectangle())
      }.accessibilityLabel(marked ? tr("取消收藏", "Unsave") : tr("收藏", "Bookmark"))
    }.buttonStyle(.plain).padding(.vertical, 16)
      .task(id: replay.timelineKey) { await library.resolveEnd(replay) }
  }
}
