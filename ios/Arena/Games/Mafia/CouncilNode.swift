import Foundation

struct CouncilNode {
  let turn: Int
  let line: Int?
  let label: String
  static func usedPoison(_ row: Field) -> Bool {
    if row["potion"].exists { return row["potion"].text == "毒药" }
    let text = row["text"].text
    return text.hasPrefix("使用毒药") || text.prefix(while: { $0 != "（" }).contains("毒杀")
  }
  static func finalKnife(_ row: Field) -> Bool {
    if row["final"].exists { return row["final"].flag }
    return row["seat"].text.isEmpty || row["text"].text.hasPrefix("决定")
  }
  static let names = [
    "whisper": "狼队密议", "wolf_chat": "狼队决策", "seer": "查验", "witch": "用药决策", "hunter": "开枪",
    "speech": "发言",
    "election_vote": "警长投票", "vote": "放逐投票", "farewell": "遗言", "badge": "警徽",
  ]
  static func visible(_ row: Field, _ reveal: Bool) -> Bool {
    reveal
      || !(row["secret"].flag
        || ["whisper", "wolf_chat", "witch", "seer"].contains(row["type"].text))
  }
  static func timeline(_ log: [Field], _ turns: Int, reveal: Bool) -> [Self] {
    var groups = Array(repeating: [Self](), count: max(0, turns) + 1)
    var heal = true
    var poison = true
    var speeches = Set<Int>()
    for (i, row) in log.enumerated() where visible(row, reveal) {
      let t = row["turn"].int
      let type = row["type"].text
      let target = row["target"].text
      guard t > 0, groups.indices.contains(t), var name = names[type] else { continue }
      if type == "witch" {
        if target.isEmpty && !heal && !poison { continue }
        if target == row["seat"].text {
          heal = false
          poison = false
        } else if !target.isEmpty {
          if usedPoison(row) { poison = false } else { heal = false }
        }
      }
      if type == "speech" { speeches.insert(t) }
      if row["campaign"].flag { name = "竞选发言" }
      if row["defense"].flag { name = "平票辩护" }
      groups[t].append(Self(turn: t, line: i, label: name))
    }
    return groups.indices.flatMap { t in
      groups[t] + [
        Self(turn: t, line: nil, label: t == 0 ? "开局" : speeches.contains(t) ? "发言结束" : "阶段结算")
      ]
    }
  }
}
