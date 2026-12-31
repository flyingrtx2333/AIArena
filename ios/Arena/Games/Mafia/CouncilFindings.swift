import Foundation

/// Final public statements and ballots, following public/games/mafia/recap.js.
/// Each finding points back to the decision that established it.
struct CouncilFinding: Identifiable {
  let label, text, key: String
  var id: String { label + key }
  init(_ label: String, _ text: String, _ row: Field) {
    self.label = label
    self.text = text
    key = "\(row["turn"].int)/\(row["type"].text)/\(row["seat"].text)"
  }

  // Preserve journal order when there are ties, and count a pair only once.
  private struct Pairs {
    var seats = [String]()
    var rows = [String: [(target: String, row: Field)]]()
    mutating func put(_ s: String, _ target: String, _ row: Field) {
      if rows[s] == nil { seats.append(s) }
      if let i = rows[s]?.firstIndex(where: { $0.target == target }) {
        rows[s]?[i].row = row
      } else {
        rows[s, default: []].append((target, row))
      }
    }
    var leader: (seat: String, entries: [(target: String, row: Field)])? {
      guard let seat = seats.max(by: { rows[$0, default: []].count < rows[$1, default: []].count }),
        let entries = rows[seat]
      else { return nil }
      return (seat, entries)
    }
  }

  static func read(_ state: Field, _ rows: [Field], names: [String: String]) -> [Self] {
    guard !state["result"].text.isEmpty else { return [] }
    let seats = state["seats"].strings
    func name(_ seat: String) -> String { names[seat] ?? seat }
    func wolf(_ seat: String) -> Bool { state["players"][seat]["team"].text == "wolf" }
    let wolves = seats.filter(wolf)
    let log = rows.filter { !$0["secret"].flag && ["vote", "speech"].contains($0["type"].text) }
    let votes = log.filter { $0["type"].text == "vote" }
    let ballots = Dictionary(grouping: votes, by: { $0["turn"].int })
    var first = Pairs()
    var backing = Pairs()
    var aligned = Pairs()
    var protected = Pairs()
    var result = [Self]()
    let claim = try? NSRegularExpression(pattern: "(?:^|，)我(?:先|就|一直)?(?:保|信|站边)([^，,。]+)(?:，|$)")
    for r in log {
      let from = r["seat"].text
      let to = r["target"].text
      if r["day"].int == 1 && !wolf(from) && wolf(to) { first.put(from, to, r) }
      if r["type"].text != "speech" { continue }
      for clause in r["text"].text.components(separatedBy: CharacterSet(charactersIn: "。！!；;")) {
        if clause.range(of: "[?“”「」？]|如果|要是|假如|只要|除非", options: .regularExpression) != nil {
          continue
        }
        guard
          let match = claim?.firstMatch(
            in: clause, range: NSRange(clause.startIndex..., in: clause)),
          let range = Range(match.range(at: 1), in: clause),
          let seat = seats.first(where: { name($0) == String(clause[range]) }), seat != from
        else { continue }
        backing.put(from, seat, r)
      }
    }
    func totals(_ rows: [Field]) -> [String: Double] {
      var counts = [String: Double]()
      for r in rows where !r["target"].text.isEmpty {
        counts[r["target"].text, default: 0] += max(1, r["weight"].double)
      }
      return counts
    }
    var prior = [Int: [Field]]()
    var swing: Self?
    for turn in ballots.keys.sorted() {
      guard let list = ballots[turn], let day = list.first?["day"].int else { continue }
      for r in list {
        let from = r["seat"].text
        let to = r["target"].text
        if !to.isEmpty && !wolf(from) && !wolf(to)
          && list.contains(where: { wolf($0["seat"].text) && $0["target"].text == to })
        {
          aligned.put(from, String(turn), r)
        }
      }
      let counts = totals(list)
      guard let old = prior.updateValue(list, forKey: day), let high = counts.values.max(),
        counts.values.filter({ $0 == high }).count == 1
      else { continue }
      let previous = totals(old)
      for r in list {
        let from = r["seat"].text
        let to = r["target"].text
        guard counts[to] == high,
          let was = old.first(where: { $0["seat"].text == from })?["target"].text,
          !was.isEmpty, was != to, previous[was] == previous.values.max()
        else { continue }
        var after = counts
        let weight = max(1, r["weight"].double)
        after[to, default: 0] -= weight
        after[was, default: 0] += weight
        let top = after.values.max()
        let leaders = after.keys.filter { after[$0] == top }
        guard let leader = leaders.first, leaders.count > 1 || leader != to else { continue }
        let outcome = leaders.count > 1 ? tr("仍平票", "the vote would have tied")
          : name(leader) + tr("票数最高", " would have led")
        let change = name(from) + tr("改投", " switched to ") + name(to)
        swing = Self("关键改票", change + tr("，若不改票则", ". Otherwise ") + outcome, r)
        break
      }
    }
    if let swing { result.append(swing) }
    let replies = log.filter { !$0["reply_to"].text.isEmpty }
    if let r = replies.last(where: { $0["interrupt"].flag }) ?? replies.first(where: {
      $0["challenge"].text == "查杀"
    }) ?? replies.last {
      let label = r["interrupt"].flag ? "主动插话" : r["autonomous"].flag ? "现场回应" : "现场对质"
      let suffix =
        !r["autonomous"].flag && !r["challenge"].text.isEmpty ? " · " + gameText(r["challenge"].text) : ""
      result.append(
        Self(label, name(r["seat"].text) + tr(" 回应 ", " answered ") + name(r["reply_to"].text) + suffix, r))
    }
    if let spot = first.leader, let last = spot.entries.last {
      result.append(
        Self(
          spot.entries.count == wolves.count ? "首日点齐" : "首日识狼",
          name(spot.seat) + tr(" 点中 ", " identified ") + spot.entries.map { name($0.target) }.joined(separator: CouncilText.separator),
          last.row))
    }
    if let wrong = aligned.leader, let last = wrong.entries.last {
      let count = wrong.entries.count
      let detail = tr(" 有 \(count) 轮与狼人同投好人", " voted with wolves against the village in \(count) " + (count == 1 ? "round" : "rounds"))
      result.append(Self("同票误投", name(wrong.seat) + detail, last.row))
    }
    let hidden = wolves.filter { seat in
      state["players"][seat]["alive"].flag && !votes.contains { $0["target"].text == seat }
    }
    if prior.count >= 2, !hidden.isEmpty, let turn = ballots.keys.max(),
      let r = ballots[turn]?.first
    {
      result.append(Self("零票潜伏", hidden.map(name).joined(separator: CouncilText.separator) + tr(" 存活至终局，没吃过放逐票", " survived without a single banishment vote"), r))
    }
    var mutual: Self?
    for s in backing.seats where !wolf(s) {
      for (t, r) in backing.rows[s] ?? [] where wolf(t) {
        protected.put(t, s, r)
        if backing.rows[t]?.contains(where: { $0.target == s }) == true {
          let pair = name(s) + tr(" 与 ", " and ") + name(t)
          mutual = Self("跨阵营互保", pair + tr(" 分属两边，曾互相力保", " defended each other on opposite teams"), r)
        }
      }
    }
    if let mutual { result.append(mutual) }
    if let cover = protected.leader, let r = cover.entries.first {
      result.append(
        Self(
          "替狼担保",
          cover.entries.map { name($0.target) }.joined(separator: CouncilText.separator) + tr(" 曾公开支持狼人 ", " backed the wolf ")
            + name(cover.seat), r.row))
    }
    return result
  }
}
