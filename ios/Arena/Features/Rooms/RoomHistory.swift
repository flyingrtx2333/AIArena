import SwiftUI

@MainActor protocol RoomPlaybackSource {
  var ref: String { get }
  var isOwner: Bool { get }
  func roomFrame(_ replay: RoomReplay, turn: Int, member: String) async throws -> Field
  func playbackUsage(_ body: [String: Any]) async throws -> Field
}

extension PlayerAccount: RoomPlaybackSource {
  func playbackUsage(_ body: [String: Any]) async throws -> Field { try await post("rooms", body) }
}

// Participant archives never enter the public replay cache, bookmarks or share links.
struct RoomReplay: Identifiable {
  static var games: [Game] { Game.allCases.filter { $0.entry?.roomHistory == true } }
  let game: Game
  let number: Int
  let created: Date
  let started: Date
  let seats: Field
  let me: String
  let first: Int
  let last: Int
  var id: String { "\(game.id):\(number)" }

  init?(_ game: Game, row: Field) {
    guard Self.games.contains(game), row["id"].int < 0, row["id"].int > Int.min,
      row["latest"].exists, row["created"].double > 0 else { return nil }
    self.game = game
    number = row["id"].int
    created = Date(timeIntervalSince1970: row["created"].double)
    started = row["started_at"].double > 0 ? Date(timeIntervalSince1970: row["started_at"].double) : created
    seats = row["roomSeats"]
    me = row["me"].text
    first = row["start"].int
    last = row["latest"].int
    guard first >= 0, last >= first, seats.keys.contains(where: { seats[$0]["human"].flag }) else { return nil }
    // Junqi archives have no "me". Membership is checked on each server read.
    if game == .mafia && !seats[me]["human"].flag { return nil }
  }

  var models: [String] {
    seats.keys.compactMap { key in
      let seat = seats[key]
      guard !seat["human"].flag, !seat["model"].text.isEmpty else { return nil }
      return Hub.shortName(seat["model"].text)
    }
  }

  func matches(_ term: String) -> Bool {
    guard !term.isEmpty else { return true }
    let names = seats.keys.map { Cast.roomName(seats[$0]) }
    let text = ArenaLanguage.searchKey(
      ([game.id, game.searchNames, "真人局"] + names + models + models.map(Hub.label)).joined(separator: " "))
    return ArenaLanguage.searchKey(term).split(whereSeparator: \.isWhitespace).allSatisfy {
      if $0.hasPrefix("#") || Int($0) != nil { return $0 == "#\(-number)" || $0 == String(-number) }
      return $0 == "vs" || text.contains($0)
    }
  }

  static func entries(_ game: Game, status: Field) -> [RoomReplay] {
    var seen = Set<Int>()
    return status["matches"].rows.compactMap { RoomReplay(game, row: $0) }
      .filter { seen.insert($0.number).inserted }.sorted { $0.created > $1.created }
  }

  func framePath(_ turn: Int) -> String? {
    guard (first...last).contains(turn) else { return nil }
    return "games/\(game.id)/frame?id=\(number)&turn=\(turn)"
  }

  func accepts(_ frame: Field, at turn: Int) -> Bool {
    let state = frame["state"]
    guard framePath(turn) != nil, state["turn"].exists, state["turn"].int == turn else { return false }
    return game == .junqi ? state["board"].strings.count == 129 : state["players"][me].exists
  }
}

@MainActor protocol RoomHistorySource {
  var ref: String { get }
  func roomHistory(_ game: Game) async throws -> [RoomReplay]
}

extension PlayerAccount: RoomHistorySource {}

@MainActor @Observable final class ParticipantHistory {
  private var member = ""
  private var revision = 0
  private var archive = [RoomReplay]()
  private(set) var loading = false
  private(set) var failed = false

  func rows(for account: any RoomHistorySource) -> [RoomReplay] {
    !member.isEmpty && member == account.ref ? archive : []
  }

  func load(_ account: any RoomHistorySource, games: [Game]) async {
    revision += 1
    let current = revision
    if member != account.ref { archive = []; member = account.ref }
    failed = false
    loading = true
    defer { if current == revision { loading = false } }
    guard !member.isEmpty else { return }
    var updated = [RoomReplay]()
    for game in RoomReplay.games where games.contains(game) {
      guard !Task.isCancelled, current == revision, member == account.ref else { return }
      let rows = try? await account.roomHistory(game)
      guard !Task.isCancelled, current == revision, member == account.ref else { return }
      if let rows {
        updated += rows
      } else {
        failed = true
        updated += archive.filter { $0.game == game }
      }
    }
    archive = updated.sorted {
      $0.started == $1.started ? $0.id < $1.id : $0.started > $1.started
    }
  }
}

struct HistoryScope: View {
  @Binding var onlyMine: Bool
  var body: some View {
    Picker(tr("参赛范围", "Participation"), selection: $onlyMine) {
      Text(tr("全部对局", "All matches")).tag(false)
      Text(tr("只看我的", "Mine only")).tag(true)
    }.pickerStyle(.segmented).accessibilityIdentifier("history-scope")
  }
}

struct ParticipantMatches: View {
  let library: Library
  let account: any RoomPlaybackSource
  let rows: [RoomReplay]
  @State private var selected: RoomReplay?
  @State private var archive: FlagArchive?

  var body: some View {
    let member = account.ref
    LazyVStack(spacing: 0) {
      ForEach(rows) { row in
        Button {
          if row.game == .junqi {
            archive = FlagArchive(account: account, member: member, replay: row)
          } else {
            selected = row
          }
        } label: {
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text(row.game.title).font(.headline)
              Text(tr("我的", "Mine")).font(.caption.bold()).foregroundStyle(Color.ice)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(Color.ice.opacity(0.12), in: RoundedRectangle(cornerRadius: 5))
              Spacer()
              Image(systemName: "play.circle").foregroundStyle(Color.ice)
            }
            HStack {
              Text(row.started, format: .dateTime.year().month().day().hour().minute())
              Text("·  \(row.last) " + row.game.unit)
            }.font(.caption).foregroundStyle(Color.dim)
            Text(row.seats.keys.map { Cast.roomName(row.seats[$0]) }.joined(separator: " · "))
              .font(.subheadline).lineLimit(3)
          }.padding(.vertical, 12).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier("room-replay-" + row.id)
        Divider()
      }
    }
    .fullScreenCover(item: $archive) { Theater(archive: $0, library: library) }
    .sheet(item: $selected) { replay in
      NavigationStack {
        CouncilRoomPlayback(account: account, member: member, replay: replay)
          .toolbar { ToolbarItem(placement: .cancellationAction) {
            Button(tr("完成", "Done")) { selected = nil }
          } }
      }.preferredColorScheme(.dark)
    }
  }
}

struct RoomHistoryButton: View {
  let library: Library
  private var account: PlayerAccount { library.account }
  let game: Game
  @State private var showing = false

  var body: some View {
    Button { showing = true } label: {
      HStack {
        Label(tr("我的房间回放", "My room replays"), systemImage: "clock.arrow.circlepath")
        Spacer()
        Image(systemName: "chevron.right").font(.caption)
      }.font(.subheadline.bold()).frame(minHeight: 44).foregroundStyle(Color.ice).contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityIdentifier("room-history")
      .sheet(isPresented: $showing) {
        RoomHistory(library: library, member: account.ref, game: game)
          .id(account.ref)
      }
      .onChange(of: account.ref) { showing = false }
  }
}

struct RoomHistory: View {
  let library: Library
  private var account: PlayerAccount { library.account }
  @State private var archive: FlagArchive?
  let member: String
  @State var game: Game
  @Environment(\.dismiss) private var dismiss
  @State private var rows = [RoomReplay]()
  @State private var failure = ""
  @State private var loading = true
  @State private var revision = 0

  private func load() async {
    revision += 1
    let current = revision
    loading = true
    failure = ""
    rows = []
    defer { if revision == current { loading = false } }
    do {
      guard account.ref == member else { throw CancellationError() }
      let list = try await account.roomHistory(game)
      guard !Task.isCancelled, revision == current, account.ref == member else { return }
      rows = list
    } catch {
      if !Task.isCancelled && revision == current { failure = error.localizedDescription }
    }
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 4) {
        Picker(tr("游戏", "Game"), selection: $game) {
          ForEach(library.availableGames.filter { RoomReplay.games.contains($0) }) { game in Text(game.title).tag(game) }
        }.pickerStyle(.segmented).padding(.horizontal)
        List {
          if loading { ProgressView() }
          else if !failure.isEmpty {
            Text(failure).foregroundStyle(.orange)
            Button(tr("重试", "Retry")) { Task { await load() } }
          } else if rows.isEmpty {
            Text(tr("还没有已结束的房间对局", "No finished room matches")).foregroundStyle(.secondary)
          } else if account.ref == member {
            ForEach(rows) { replay in
              let label = VStack(alignment: .leading, spacing: 8) {
                HStack {
                  Text("#\(-replay.number)").font(.headline)
                  Spacer()
                  Text(replay.created, format: .dateTime.year().month().day().hour().minute())
                    .font(.footnote).foregroundStyle(.secondary)
                }
                Text(replay.seats.keys.map { Cast.roomName(replay.seats[$0]) }.joined(separator: " · "))
                  .font(.subheadline).lineLimit(3)
                Text("\(replay.last) " + replay.game.unit).font(.footnote).foregroundStyle(Color.ice)
              }.padding(.vertical, 5)
              Group {
                if replay.game == .junqi {
                  Button { archive = FlagArchive(account: account, member: member, replay: replay) } label: { label }
                    .buttonStyle(.plain)
                } else {
                  NavigationLink {
                    CouncilRoomPlayback(account: account, member: member, replay: replay)
                  } label: { label }
                }
              }.accessibilityIdentifier("room-replay-" + replay.id)
            }
          }
        }.refreshable { await load() }.arenaForm()
      }
      .navigationTitle(tr("我的房间回放", "My room replays")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(tr("完成", "Done")) { dismiss() } }
      .task(id: game) { await load() }
    }
    .fullScreenCover(item: $archive) { Theater(archive: $0, library: library) }
    .onChange(of: account.ref) { dismiss() }
    .preferredColorScheme(.dark)
  }
}
