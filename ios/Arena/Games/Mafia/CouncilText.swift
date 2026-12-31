import Foundation

// Keep protocol labels and journal rows in their original language. Only render
// fields the current perspective has already received, never a seat's hidden card.
enum CouncilText {
  private static let labels = [
    "选人": "Lineup", "狼队决策": "Wolf vote", "用药决策": "Potions", "警长投票": "Sheriff vote", "警徽": "Badge",
    "竞选发言": "Campaign speech", "发言结束": "Discussion ends", "阶段结算": "Round results",
    "警长竞选": "Sheriff election", "选择空刀": "Skip attack", "狼队决定空刀": "No attack",
    "警长决定发言顺序": "Choose speaking order", "上警报名": "Sheriff sign-up",
    "竞选警长": "Run for sheriff", "是否竞选警长？": "Run for sheriff?", "上警": "Run", "不上警": "Decline",
    "顺时针": "Clockwise", "逆时针": "Counterclockwise", "选举警长": "Elect a sheriff",
    "警长选择顺时针发言。": "The sheriff chose clockwise order.",
    "警长选择逆时针发言。": "The sheriff chose counterclockwise order.",
    "天亮了，开始竞选警长。竞选结束后公布昨夜结果。":
      "Daybreak. Elect a sheriff before revealing what happened overnight.",
    "警选中止，本局无警长。": "Election canceled. No sheriff this game.",
    "警徽传递": "Sheriff’s badge", "警徽去向": "Sheriff’s badge", "移交警徽": "Pass the badge",
    "撕毁警徽": "Discard badge", "警徽流失": "No sheriff",
    "愚者翻牌，警徽作废。": "The Fool revealed their role. The badge is void.",
    "当选警长": "Elected sheriff", "竞选结果": "Election result", "票数相同": "Tie",
    "投票结果": "Vote result", "放逐结果": "Banishment", "愚者翻牌": "Fool revealed",
    "免于放逐": "Spared", "平票复投": "Runoff vote", "警长复投": "Sheriff runoff",
    "本局无警长": "No sheriff", "平票，进入加赛": "Tie. Runoff next.", "平票，无人出局": "Tie. No one out.",
    "全员弃票": "Everyone abstained", "投票结果：平票或无人有效投票，今日无人出局。":
      "Tie or no valid votes. No one was banished.",
    "全员上警": "Everyone ran", "无人上警": "No candidates", "全员退水": "All candidates withdrew",
    "再次平票": "Another tie", "无人投出有效票": "No valid votes",
    "轮到你发言": "Your turn", "说完了": "End turn", "公开发言，留空放弃": "Speak publicly or leave blank to pass",
    "结束讨论": "End chat", "再谈一轮": "Another round", "仅狼队可见（选填）": "Wolves only (optional)",
    "放弃遗言": "Skipped last words", "放弃发言": "Passed", "出局遗言": "Last words", "结束遗言": "Finish",
    "说完遗言或留空跳过": "Last words or leave blank to skip", "密议": "Wolf chat", "狼队提议": "Wolf proposal",
    "选择刀口 · 狼队同时投票": "Choose a victim · Wolves vote together", "狼队密语（选填）": "Wolf chat (optional)",
    "提议目标": "Suggested target", "狼人空刀": "No attack", "空刀": "Skip attack", "锁定目标": "Target chosen",
    "查验完成": "Checked", "查验一人的阵营": "Check a player’s team",
    "女巫用药": "Witch’s potions", "女巫救助": "Witch’s antidote", "女巫下毒": "Witch’s poison",
    "女巫未用药": "No potion", "未使用药水": "No potion used", "未用药": "No potion",
    "使用药水": "Use potion", "不用药": "Skip", "今晚没有刀口": "No attack tonight",
    "今晚是否用毒？": "Use poison tonight?",
    "已救下": "Saved", "已下毒": "Poisoned", "首夜自救，耗尽解药和毒药": "Saved self using both potions",
    "你已出局，是否开枪？": "You’re out. Fire your shot?", "不开枪": "Don’t shoot", "未开枪": "No shot",
    "带走": "Shot", "猎人带走": "Shot", "毒杀": "Poisoned", "狼刀": "Wolf attack", "夜间出局": "Out at night",
    "自爆": "Self-destruct", "被放逐": "Banished", "当面对质": "Confrontation", "质疑": "Challenge",
    "回应": "Reply", "怀疑": "Suspects", "1 票": "1 vote", "1.5 票": "1.5 votes",
    "好人阵营胜": "Village wins", "狼人阵营胜": "Wolves win", "好人获胜": "Village wins", "狼人获胜": "Wolves win",
    "屠民": "All villagers out", "屠神": "All special roles out", "神民全灭": "Village wiped out",
    "首夜行动": "First night", "夜幕降临": "Nightfall",
    "昨夜结果": "Night results", "公布昨夜结果": "Night results", "昨夜没有其他玩家出局": "No other deaths last night",
    "天黑请闭眼": "Close your eyes", "对局中": "In progress",
    "每晚查验一人的阵营": "Check one player’s team each night.",
    "与狼队密议，淘汰全部神职或村民": "Work with the wolves to eliminate all special roles or all villagers.",
    "每晚最多使用一种药": "Use at most one potion each night.",
    "从发言和票型中找出狼人": "Find wolves by following speeches and votes.",
    "被刀或放逐时可开枪，中毒除外": "You can shoot if attacked or banished, but not if poisoned.",
    "首次被放逐可免死，失去投票权": "Survive your first banishment but lose your vote.",
    "旧版狼人杀对局仅供回看，请重置房间后重新开局": "This older game is replay only. Reset the room to start again.",
    "已更换模型，恢复后从暂停处继续。": "Model changed. Resume to continue.",
    "关键改票": "Deciding vote", "主动插话": "Interruption", "现场回应": "Reply", "现场对质": "Confrontation",
    "首日点齐": "All wolves spotted", "首日识狼": "Day 1 read", "同票误投": "Voted with wolves",
    "零票潜伏": "Under the radar", "跨阵营互保": "Mutual defense", "替狼担保": "Defended a wolf",
    "查杀": "Wolf claim", "金水": "Cleared", "待选形象": "Select", "需重选": "Choose again",
  ]

  static func english(_ value: String) -> String? { labels[value] }
  static var separator: String { tr("、", ", ") }
  static func round(_ day: Int, night: Bool) -> String {
    night ? tr("第 \(day) 夜", "Night \(day)") : tr("第 \(day) 天", "Day \(day)")
  }
  static func votes(_ count: Double) -> String {
    let number = String(format: "%g", count)
    return tr(number + " 票", number + (count == 1 ? " vote" : " votes"))
  }
  static func lineup(wolves: Int, villagers: Int, specials: Int) -> String {
    let wolvesLabel = wolves == 1 ? "1 wolf" : "\(wolves) wolves"
    let villagersLabel = villagers == 1 ? "1 villager" : "\(villagers) villagers"
    return tr("\(wolves) 狼 · \(specials) 神 · \(villagers) 民", "\(wolvesLabel) · \(specials) special · \(villagersLabel)")
  }
  static func seat(_ number: Int) -> String { tr("\(number) 号", "Seat \(number)") }

  // The public feed uses model aliases. Do not run real players' room names
  // through this table. Duplicate model families get a seat number below.
  private static let publicLabels: [String: String] = {
    let brands = [
      "混元四": "HY4", "混元": "HY4", "小米": "MiMo", "智谱": "GLM", "千问": "Qwen", "豆包": "Doubao",
      "阶跃": "Step", "百川": "Baichuan", "零一": "Yi", "海螺": "MiniMax",
      "GPT": "GPT", "Kimi": "Kimi", "Claude": "Claude", "MiniMax": "MiniMax",
      "Gemini": "Gemini", "Grok": "Grok", "Nemotron": "Nemotron", "DeepSeek": "DeepSeek",
    ]
    var labels: [String: String] = [:]
    for prefix in ["", "小", "老", "阿", "大", "小小", "大大", "老大", "东", "南", "西", "北"] {
      for (base, english) in brands { labels[prefix + base] = english }
    }
    for fish in ["大肥鱼", "小肥鱼", "胖头鱼", "河豚", "锦鲤", "鲨鱼", "鲸鱼", "飞鱼", "鳕鱼", "金鱼", "鲈鱼", "鳐鱼"] {
      labels["蓝色" + fish] = "DeepSeek"
    }
    return labels
  }()
  static func publicName(_ raw: String) -> String {
    if ArenaLanguage.isEnglish { return publicLabels[raw] ?? gameText(raw) }
    return tr(raw, raw)
  }

  static func distinctNames(_ names: [String]) -> [String] {
    let keys = names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    let counts = Dictionary(grouping: keys, by: { $0 }).mapValues(\.count)
    return names.enumerated().map { i, name in
      counts[keys[i]] == 1 ? name : tr("\(i + 1)号 ", "#\(i + 1) ") + name
    }
  }

  static func roomNames(_ seats: Field) -> [String: String] {
    let keys = seats.keys
    let labels = keys.map { key -> String in
      let info = seats[key]
      if info["reserved"].flag { return tr("空位", "Open") }
      if !info["human"].flag && info["avatar"].text == "unassigned" { return tr("待选", "Select") }
      let name = Cast.roomName(info)
      return name.isEmpty ? key : name
    }
    return Dictionary(uniqueKeysWithValues: zip(keys, distinctNames(labels)))
  }
}

extension CouncilText {
  // The server usually expands seat references before transmission. Resolve a
  // whole reference (or a stable choice key), never replace substrings in chat.
  static func prompt(_ value: String, seats: Field, option: String = "", saveTarget: String = "") -> String {
    let names = roomNames(seats)
    func resolve(_ value: String) -> String {
      if let name = names[value] { return name }
      let matches = seats.keys.filter {
        seats[$0]["name"].text == value || $0 + " 号" == value || seats[$0]["position"].text == value
      }
      return matches.count == 1 ? names[matches[0]] ?? value : value
    }
    if let name = names[option] {
      let poison = value.hasPrefix("毒") && value != seats[option]["name"].text
      return poison ? tr("毒 ", "Poison ") + name : name
    }
    if option == "save", value.hasPrefix("救") {
      let target = value.dropFirst().trimmingCharacters(in: .whitespaces)
      return tr("救 ", "Save ") + (names[saveTarget] ?? resolve(target))
    }
    if value.hasPrefix("狼队密议 · 第 "), value.hasSuffix(" 轮") {
      let number = value.filter(\.isNumber)
      return tr(value, "Wolf chat · Round \(number)")
    }
    if value.hasPrefix("今晚"), let hit = value.range(of: "被刀", options: .backwards) {
      let target = value[..<hit.lowerBound].dropFirst(2).trimmingCharacters(in: .whitespaces)
      return attack(names[saveTarget] ?? resolve(target), blocked: value.hasSuffix("你不能自救"))
    }
    if value.contains(" → ") {
      return value.components(separatedBy: " · ").map { item in
        item.components(separatedBy: " → ").map { $0 == "弃票" ? gameText($0) : resolve($0) }
          .joined(separator: " → ")
      }.joined(separator: " · ")
    }
    if value.contains("天黎明：昨晚"), let body = value.components(separatedBy: "天黎明：昨晚").last {
      let targets = body.components(separatedBy: "倒下了")[0].trimmingCharacters(in: .whitespaces).components(separatedBy: "、").map(resolve)
      return tr("昨晚出局", "Out last night") + " · " + targets.joined(separator: separator)
    }
    return gameText(value)
  }

  private static func attack(_ target: String, blocked: Bool) -> String {
    tr("今晚 ", "") + target + tr("被刀", " was attacked tonight")
      + (blocked ? tr("，你不能自救", ". You can’t save yourself.") : "")
  }

  static func inspection(_ row: Field) -> String {
    if row["inspection"].exists { return row["inspection"].text }
    let action = row["text"].text.prefix { $0 != "（" && $0 != "：" }
    if action.contains("→ 狼人") || action.hasSuffix("狼人") { return "狼人" }
    if action.contains("→ 好人") || action.hasSuffix("好人") { return "好人" }
    return ""
  }

  static func note(_ text: String) -> String {
    guard let first = text.firstIndex(where: { $0 == "（" || $0 == "：" }) else { return "" }
    let start = text.index(after: first)
    if text[first] == "：" { return String(text[start...]) }
    guard let end = text.lastIndex(of: "）"), first < end else { return "" }
    return String(text[start..<end])
  }

  static func log(_ row: Field, name: (String) -> String, includeNote: Bool = true) -> String {
    let text = row["text"].text
    let type = row["type"].text
    // No game dictionary lookup or script conversion for player utterances.
    if ["speech", "farewell", "whisper"].contains(type) { return text }
    let seat = row["seat"].text
    let target = row["target"].text
    let actor = name(seat)
    let recipient = target.split(separator: ",").map { name(String($0)) }.joined(separator: separator)
    let action: String
    switch type {
    case "vote", "election_vote":
      if row["missed"].flag || text.hasPrefix("未收到选票") {
        return tr("未收到选票，按弃票处理", "No vote received. Counted as an abstention.")
      }
      guard !target.isEmpty else { return tr("选择弃票", "Abstained") }
      action = tr("投给 ", "Voted for ") + recipient
        + (row["weight"].double > 1 ? " · " + votes(row["weight"].double) : "")
    case "wolf_chat":
      if target.isEmpty {
        action = gameText(seat.isEmpty ? "狼队决定空刀" : "选择空刀")
      } else {
        action = (CouncilNode.finalKnife(row) ? tr("决定刀 ", "Chose to attack ") : tr("提议刀 ", "Proposed attacking ")) + recipient
      }
    case "seer":
      let result = inspection(row)
      action = tr("查验 ", "Checked ") + recipient + (result.isEmpty ? "" : " → " + gameText(result))
    case "witch_sight":
      return target.isEmpty ? gameText("今晚没有刀口") : attack(recipient, blocked: text.hasSuffix("你不能自救"))
    case "witch":
      if target.isEmpty {
        action = gameText("未使用药水")
      } else if target == seat {
        action = gameText("首夜自救，耗尽解药和毒药")
      } else {
        action = (CouncilNode.usedPoison(row) ? tr("使用毒药毒杀 ", "Poisoned ") : tr("使用解药救活 ", "Saved ")) + recipient
      }
    case "hunter":
      action = target.isEmpty ? gameText("未开枪") : actor + tr(" 开枪带走 ", " shot ") + recipient
    case "badge":
      if text.hasPrefix("愚者翻牌") { return gameText(text) }
      return actor + (target.isEmpty ? tr(" 撕毁警徽", " discarded the badge") : tr(" 把警徽交给 ", " passed the badge to ") + recipient)
    case "fool":
      return actor + tr(" 翻牌为愚者，免于放逐，保留发言权，失去投票权。", " revealed the Fool and stays in the game with speaking rights but no vote.")
    case "withdraw":
      return actor + tr(" 退出竞选。", " withdrew from the election.")
    case "sheriff":
      if target.isEmpty {
        return gameText(text.components(separatedBy: "，")[0]) + tr("，本局无警长。", ". No sheriff this game.")
      }
      return recipient + tr(" 当选警长，放逐票计 1.5 票。", " is sheriff. Their banishment vote counts as 1.5.")
    case "death":
      if text.hasSuffix("狼人自爆，结束发言。") {
        return recipient + tr(" 狼人自爆，结束发言。", " self-destructed as a wolf, ending discussion.")
      }
      if text.hasPrefix("投票结果：") || text.hasSuffix("被放逐出局。") {
        let count = text.components(separatedBy: "以").last?.components(separatedBy: " 票").first?.trimmingCharacters(in: .whitespaces)
        let suffix = count.flatMap(Double.init).map { " · " + votes($0) } ?? ""
        return (recipient.isEmpty ? actor : recipient) + tr(" 被放逐", " was banished") + suffix
      }
      return round(max(1, row["day"].int), night: false) + tr(" 黎明 · 昨夜出局 ", " · Out last night · ") + recipient
    case "signup":
      let list = text.components(separatedBy: " · ").dropFirst().joined(separator: " · ")
      return tr("上警 · ", "Candidates · ") + list.components(separatedBy: "、").map(name).joined(separator: separator)
    case "system":
      let day = max(1, row["day"].int)
      if text.contains("夜降临") {
        let count = text.components(separatedBy: "（").dropFirst().first?.prefix { $0.isNumber }
        let intro = count.map { "Hidden roles · \($0) players. " } ?? ""
        return tr(text, intro + "Night \(day). Close your eyes.")
      }
      if text.hasPrefix("对局结束：") {
        let info = text.dropFirst("对局结束：".count).dropLast().components(separatedBy: " · ")
        return info.map(gameText).joined(separator: " · ")
      }
      if text.contains("平安夜") || text.contains("没有其他玩家出局") {
        return round(day, night: false) + " · " + gameText(text.contains("平安夜") ? "平安夜" : "昨夜没有其他玩家出局")
      }
      if text.hasPrefix("平票加赛 · ") {
        let raw = text.dropFirst("平票加赛 · ".count).components(separatedBy: "依次辩护")[0]
        let list = raw.components(separatedBy: "、").map(name).joined(separator: separator)
        return tr("平票加赛 · ", "Runoff · ") + list + tr(" 依次辩护，其余有票玩家复投。", " defend in order. Other eligible players vote again.")
      }
      return gameText(text)
    default:
      return gameText(text)
    }
    guard includeNote else { return action }
    let reason = note(text)
    return reason.isEmpty ? action : action + tr("：", " · ") + reason
  }
}
