import SafariServices
import SwiftUI

struct TankCup: Decodable, Identifiable {
  let id, created, total, done: Int
  let status, name: String
  // Hub summaries include public player names. The complete archive only
  // supplies a count and map seeds.
  var players: [String]?
  let size, maps: Int?
  let seeds: [Int]?

  var state: String { status == "running" ? "live" : status }
  var url: URL {
    Hub.origin.appending(path: Game.tank.path).appending(queryItems: [URLQueryItem(name: "cup", value: String(id))])
  }

  func matches(_ query: String) -> Bool {
    let models = players ?? []
    let text = (["坦克大战 钢铁防线 坦克锦标赛 坦克大战锦标赛 坦克錦標賽 Tank Cup TankCup tournament 第\(id)届",
                 name] + models + models.map(Hub.label)).joined(separator: " ").lowercased()
    let index = ArenaLanguage.searchKey(text)
    return ArenaLanguage.searchKey(query).split(whereSeparator: \.isWhitespace).allSatisfy {
      if $0.hasPrefix("#") || Int($0) != nil { return $0 == "#\(id)" || $0 == String(id) }
      return index.contains($0)
    }
  }

  static func merge(_ previous: [Self], with updates: [Self]) -> [Self] {
    var byID = [Int: Self]()
    for cup in previous + updates {
      var item = cup
      if let known = byID[cup.id], known.created == cup.created {
        // Hub and archive refreshes can arrive out of order. A rescheduled
        // cup can have a new total, so only compare the same schedule.
        if known.total == cup.total && known.done > cup.done { item = known }
        item.players = cup.players ?? known.players
      }
      byID[cup.id] = item
    }
    return byID.values.sorted { ($0.created, $0.id) > ($1.created, $1.id) }
  }
}

// Keep cup numbers out of replay bookmarks, frame requests and spoiler state.
enum MatchFeed<Row>: Identifiable {
  case game(Row, String)
  case cup(TankCup)

  var id: String {
    switch self {
    case .game(_, let key): key
    case .cup(let cup): "cup-\(cup.id)"
    }
  }

  static func combine(_ games: [Row], cups: [TankCup], pinned: String? = nil,
                      replay: (Row) -> Replay) -> [Self] {
    var items = [Self]()
    var remaining = cups[...]
    for game in games {
      let row = replay(game)
      while row.key != pinned, let cup = remaining.first, cup.created >= row.created {
        items.append(.cup(cup))
        remaining = remaining.dropFirst()
      }
      items.append(.game(game, row.key))
    }
    items.append(contentsOf: remaining.map(Self.cup))
    return items
  }
}

extension MatchFeed where Row == Replay {
  // The unfiltered shelf starts with playable matches. A tournament search
  // still returns its full schedule, including events that haven't started.
  static func discover(_ games: [Replay], cups: [TankCup], selected: Game) -> [Self] {
    var seen = Set<Game>()
    var picks = [Replay]()
    if let preferred = games.first(where: { $0.kind == selected && $0.turns > 0 }) {
      seen.insert(selected)
      picks.append(preferred)
    }
    for row in games where row.turns > 0 {
      if let game = row.kind, seen.insert(game).inserted { picks.append(row) }
      if picks.count >= 4 { break }
    }
    let keys = Set(picks.map(\.key))
    let ready = cups.filter { $0.done > 0 || $0.state == "live" }
    return picks.map { .game($0, $0.key) }
      + combine(games.filter { !keys.contains($0.key) }, cups: ready) { $0 }
  }
}

struct TankCupRow: View {
  let cup: TankCup
  @State private var showing = false
  private var label: String {
    switch cup.state {
    case "live": tr("进行中", "Live")
    case "finished": tr("已完赛", "Finished")
    case "paused": tr("已暂停", "Paused")
    case "failed": tr("待处理", "On hold")
    default: tr("待确认", "Pending")
    }
  }
  var body: some View {
    Button { showing = true } label: {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 6) {
          Image(systemName: "trophy.fill").foregroundStyle(Color.sand)
          Text(tr("坦克锦标赛", "Tank Cup") + " #\(cup.id)").font(.subheadline.bold())
          Spacer(minLength: 0)
          Text(label).font(.caption.bold()).foregroundStyle(cup.state == "live" ? Color.lagoon : .sand)
          Image(systemName: "arrow.up.right").font(.caption)
        }
        if !cup.name.isEmpty && !(ArenaLanguage.isEnglish && cup.name.unicodeScalars.contains(where: { $0.properties.isIdeographic })) {
          Text(tr(cup.name, cup.name)).font(.subheadline).multilineTextAlignment(.leading)
        }
        let count = cup.size ?? cup.players?.count ?? 0
        let maps = cup.maps ?? cup.seeds?.count ?? 0
        HStack {
          Text(Date(timeIntervalSince1970: Double(cup.created)), format: .dateTime.month(.twoDigits).day())
          Text(tr("\(count) 个模型 · \(maps) 张地图", "\(count) models · \(maps) \(maps == 1 ? "map" : "maps")"))
          Spacer(minLength: 0)
          Text(tr("\(cup.done)/\(cup.total) 局", "\(cup.done)/\(cup.total) games"))
        }.font(.caption.monospacedDigit()).foregroundStyle(Color.slate)
        if cup.total > 0 && cup.state != "finished" {
          ProgressView(value: Double(cup.done), total: Double(cup.total)).tint(Color.sand)
        }
      }.padding(.vertical, 13).contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityIdentifier("tank-cup-\(cup.id)")
      .sheet(isPresented: $showing) { CupBrowser(url: cup.url).ignoresSafeArea().accessibilityIdentifier("cup-browser") }
  }
}

private struct CupBrowser: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> SFSafariViewController {
    SFSafariViewController(url: url)
  }
  func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
