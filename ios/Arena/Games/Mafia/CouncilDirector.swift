import Foundation
import Observation

// Preserve the website's node numbers. One node can contain several shots,
// e.g. the vote result must be seen before the eliminated player's last words.
struct CouncilBeat {
  enum Kind: String {
    case opening, proposal, wolf, seer, heal, poison, hold, hunter, speech, farewell, vote,
      election, badge
    case tally, dawn, dusk, phase, finish
    var ballot: Bool { self == .vote || self == .election }
    var emblem: Int? {
      switch self {
      case .proposal, .wolf: 0
      case .seer: 1
      case .heal, .hold: 2
      case .poison: 3
      case .hunter: 4
      case .vote, .election, .badge, .tally: 5
      default: nil
      }
    }
    var sound: String? {
      switch self {
      case .proposal, .wolf: "pulse"
      case .seer, .heal, .badge: "bell"
      case .poison, .dawn, .farewell: "knell"
      case .hold, .vote, .election: "paper"
      case .hunter: "rifle"
      case .tally, .finish: "gavel"
      case .dusk, .speech: "swipe"
      default: nil
      }
    }
  }
  let kind: Kind
  let title: String
  let day: Int
  let night: Bool
  let source: String
  let targets: [String]
  let text: String
  let outcome: String
  let cutoff: Int
  let focus: Bool
  var transition: Bool {
    kind == .opening || kind == .dusk || (kind == .dawn && title == "破晓")
  }
  var callout: String {
    kind == .dawn
      ? tr("白天请睁眼", "Open your eyes")
      : tr("天黑请闭眼", "Close your eyes")
  }
  let duration: Double
  let hit: Double
  var target: String { targets.first ?? "" }
  var cueTime: Double { duration * hit }
  init(
    _ kind: Kind, _ title: String, day: Int = 1, night: Bool = false, source: String = "",
    targets: [String] = [],
    text: String = "", outcome: String = "", cutoff: Int = 0, focus: Bool = false
  ) {
    self.kind = kind
    self.title = title
    self.day = day
    self.night = night
    self.source = source
    self.targets = targets
    self.text = text
    self.outcome = outcome
    self.cutoff = cutoff
    self.focus = focus
    let timing: (Double, Double)
    switch kind {
    case .opening: timing = (3.15, 0)
    case .proposal: timing = focus ? (4.0, 0.27) : (2.45, 0.47)
    case .wolf, .seer, .heal, .poison, .hunter: timing = (4.55, 0.36)
    case .hold: timing = (2.2, 0.3)
    case .speech, .farewell:
      timing = (min(12, max(focus ? 5.0 : 3.75, Double(text.count) * 0.138 + 1.1)), 0.16)
    case .vote, .election, .badge: timing = (1.85, 0.44)
    case .tally: timing = (3.1, 0.4)
    case .dawn: timing = (3.65, 0.52)
    case .dusk: timing = (3.2, 0.60)
    case .phase: timing = (1.75, 0)
    case .finish: timing = (3.4, 0.2)
    }
    duration = timing.0
    hit = timing.1
  }

  static func live(from row: Field, day defaultDay: Int, seats: [String], cutoff: Int) -> Self? {
    let type = row["type"].text
    let seat = row["seat"].text
    let targetRaw = row["target"].text
    let text = row["text"].text
    let targets = targetRaw.split(separator: ",").map(String.init).filter { seats.contains($0) }
    let d = max(1, row["day"].exists ? row["day"].int : defaultDay)
    switch type {
    case "whisper":
      return Self(.proposal, "狼队密议", day: d, night: true, source: seat, targets: targets, text: text, cutoff: cutoff, focus: true)
    case "wolf_chat":
      let isProposal = row["final"].exists ? !row["final"].flag : text.hasPrefix("提议")
      return Self(isProposal ? .proposal : .wolf, isProposal ? "狼队提议" : "狼人袭击", day: d, night: true, source: seat, targets: targets, text: text, outcome: isProposal ? "提议目标" : (targets.isEmpty ? "空刀" : "袭击"), cutoff: cutoff, focus: !isProposal)
    case "seer":
      let outcome = row["inspection"].exists ? row["inspection"].text : text.contains("狼人") ? "狼人" : text.contains("好人") ? "好人" : ""
      return Self(.seer, "预言家查验", day: d, night: true, source: seat, targets: targets, text: text, outcome: outcome, cutoff: cutoff, focus: true)
    case "witch", "witch_save", "witch_poison":
      let potion = row["potion"].text
      if type == "witch_save" || potion == "解药" || (potion.isEmpty && (text.contains("解药") || text.contains("救"))) {
        return Self(.heal, "女巫救助", day: d, night: true, source: seat, targets: targets, text: text, outcome: "救助", cutoff: cutoff, focus: true)
      } else if type == "witch_poison" || potion == "毒药" || (potion.isEmpty && text.contains("毒")) {
        return Self(.poison, "女巫下毒", day: d, night: true, source: seat, targets: targets, text: text, outcome: "下毒", cutoff: cutoff, focus: true)
      } else {
        return Self(.hold, "女巫未用药", day: d, night: true, source: seat, text: text, cutoff: cutoff)
      }
    case "hunter":
      return Self(.hunter, "猎人开枪", day: d, night: false, source: seat, targets: targets, text: text, outcome: targets.isEmpty ? "未开枪" : "开枪", cutoff: cutoff, focus: !targets.isEmpty)
    case "speech":
      let title = row["campaign"].flag ? "竞选发言" : "白天发言"
      let outcome = row["reply_to"].text.isEmpty ? "发言" : "回应"
      return Self(.speech, title, day: d, night: false, source: seat, targets: row["reply_to"].text.isEmpty ? targets : [row["reply_to"].text], text: text, outcome: outcome, cutoff: cutoff, focus: true)
    case "farewell":
      return Self(.farewell, "出局遗言", day: d, night: false, source: seat, text: text, cutoff: cutoff, focus: true)
    case "vote":
      return Self(.vote, "放逐投票", day: d, night: false, source: seat, targets: targets, text: text, outcome: targets.isEmpty ? "弃票" : "投票", cutoff: cutoff)
    case "election_vote":
      return Self(.election, "警长投票", day: d, night: false, source: seat, targets: targets, text: text, outcome: targets.isEmpty ? "弃票" : "投票", cutoff: cutoff)
    case "sheriff", "badge":
      return Self(.badge, "警徽传递", day: d, night: false, source: seat, targets: targets, text: text, outcome: "警徽", cutoff: cutoff)
    case "death":
      if text.contains("放逐") {
        return Self(.tally, "放逐结果", day: d, night: false, targets: seat.isEmpty ? targets : [seat], text: text, outcome: "放逐出局", cutoff: cutoff)
      }
      return Self(.dawn, "破晓", day: d, night: false, targets: seat.isEmpty ? targets : [seat], text: text, outcome: "昨夜出局", cutoff: cutoff)
    case "dawn":
      return Self(.dawn, "破晓", day: d, night: false, targets: targets, text: text, outcome: text.isEmpty ? "平安夜" : text, cutoff: cutoff)
    case "dusk":
      return Self(.dusk, "夜幕降临", day: d, night: true, text: text.isEmpty ? "天黑请闭眼" : text, cutoff: cutoff)
    default:
      if text.contains("平票加赛") {
        return Self(.tally, "票数相同", day: d, night: false, targets: targets, text: text, outcome: "平票加赛", cutoff: cutoff)
      }
      if text.contains("夜降临") {
        return Self(.dusk, "夜幕降临", day: d, night: true, text: text, outcome: "天黑请闭眼", cutoff: cutoff)
      }
      if text.contains("平安夜") {
        return Self(.dawn, "破晓", day: d, night: false, text: text, outcome: "平安夜", cutoff: cutoff)
      }
      return nil
    }
  }

  static func sequence(
    _ log: [Field], nodes: [CouncilNode], index: Int, before: Field, after: Field, reveal: Bool
  ) -> (start: Int, shots: [Self]) {
    let node = nodes[index]
    let turn = node.turn
    let prev = index > 0 ? nodes[index - 1] : nil
    let phase = before["phase"].text
    let day = max(1, before["day"].int)
    let sameTurn = log.indices.filter { log[$0]["turn"].int == turn }
    let start =
      prev?.turn == turn
      ? (prev?.line ?? -1) + 1 : sameTurn.first ?? log.prefix { $0["turn"].int < turn }.count
    let end = node.line.map { $0 + 1 } ?? sameTurn.last.map { $0 + 1 } ?? start
    if turn == 0 {
      return (0, [Self(.opening, "黑夜行动", day: day, night: true, text: "天黑请闭眼", cutoff: end)])
    }
    let state = after["state"]
    let events = after["events"].rows
    let isNight = phase == "night" || phase == "dawn"
    let isVote = phase == "day_vote"
    // In a sheriff election the table has already woken before the night report.
    let dawnTitle = phase == "dawn" ? "昨夜结果" : "破晓"
    var shots = [Self]()
    // Resolve public notices in journal order, including those embedded between
    // two action nodes (a hunter shot, farewell or sheriff transfer).
    for i in sameTurn where i >= start && i < end {
      let row = log[i]
      let type = row["type"].text
      guard CouncilNode.visible(row, reveal) else { continue }
      let seat = row["seat"].text
      let target = row["target"].text
      let text = row["text"].text
      let targets = target.split(separator: ",").map(String.init).filter {
        before["seats"].strings.contains($0)
      }
      let currentDay = max(1, row["day"].exists ? row["day"].int : day)
      func add(
        _ kind: Kind, _ title: String, _ outcome: String = "", focus: Bool = false,
        night: Bool = false, subject: String? = nil, to: [String]? = nil
      ) {
        shots.append(
          Self(
            kind, title, day: currentDay, night: night, source: subject ?? seat,
            targets: to ?? targets, text: text, outcome: outcome, cutoff: i + 1, focus: focus))
      }
      if i == node.line {
        switch type {
        case "whisper":
          add(.proposal, "狼队密议", focus: i == sameTurn.first, night: true)
        case "wolf_chat":
          let proposal = row["final"].exists ? !row["final"].flag :
            text.hasPrefix("提议")
            || (!text.hasPrefix("决定")
              && sameTurn.contains { $0 > i && log[$0]["type"].text == "wolf_chat" })
          if proposal {
            add(.proposal, "狼队提议", targets.isEmpty ? "空刀" : "提议目标", night: true)
            // Early matches logged only the proposals. Use the resolved
            // wolf victim or save, never a guess based on proposal order.
            let wolves = sameTurn.filter { log[$0]["type"].text == "wolf_chat" }
            if !row["final"].exists && wolves.last == i && wolves.allSatisfy({ log[$0]["text"].text.hasPrefix("提议") }) {
              let victim =
                events.first { $0["type"].text == "death" && $0["cause"].text == "狼刀" }?["seat"]
                .text
                ?? events.first { $0["type"].text == "witch_save" }?["target"].text
              if let victim, let proposer = wolves.last(where: { log[$0]["target"].text == victim })
              {
                shots.append(
                  Self(
                    .wolf, "狼人袭击", day: currentDay, night: true,
                    source: log[proposer]["seat"].text, targets: [victim], outcome: "锁定目标",
                    cutoff: i + 1, focus: true))
              }
            }
          } else {
            let empty = targets.isEmpty && (row["final"].flag || text.contains("空刀"))
            add(.wolf, empty ? "狼人空刀" : "狼人袭击", empty ? "空刀" : "锁定目标", focus: true, night: true)
          }
        case "seer":
          let team =
            events.first {
              $0["type"].text == "seer" && $0["seat"].text == seat && $0["target"].text == target
            }?["team"].text ?? before["players"][target]["team"].text
          add(
            .seer, "预言家查验", team == "wolf" ? "狼人" : team == "good" ? "好人" : "查验完成", focus: true,
            night: true)
        case "witch":
          let action = events.first {
            ["witch_save", "witch_poison"].contains($0["type"].text) && $0["seat"].text == seat
          }
          if targets.isEmpty {
            add(.hold, "女巫留药", "未用药", night: true)
          } else if action?["type"].text == "witch_poison" || (action == nil && CouncilNode.usedPoison(row))
          {
            add(.poison, "女巫毒药", "已下毒", focus: true, night: true)
          } else {
            add(.heal, seat == target ? "双药自救" : "女巫解药", "已救下", focus: true, night: true)
          }
        case "hunter": add(.hunter, "猎人开枪", "带走", focus: true)
        case "farewell": add(.farewell, "出局遗言", focus: true)
        case "vote", "election_vote":
          let weight = row["weight"].double > 1 || before["sheriff"].text == seat
          add(
            type == "vote" ? .vote : .election, node.label,
            targets.isEmpty ? "弃票" : weight ? "1.5 票" : "1 票")
        case "badge": add(.badge, "警徽去向", targets.isEmpty ? "撕毁警徽" : "移交警徽")
        case "speech":
          let replying = row["reply_to"].text
          let claim = ["我是预言家", "我跳预言家", "我是女巫", "我是猎人", "我验了", "查杀", "我昨夜验", "我昨晚验"].contains(
            where: text.contains)
          let focus =
            claim || row["defense"].flag || !replying.isEmpty || before["sheriff"].text == seat
            || !sameTurn.contains { $0 < i && log[$0]["type"].text == "speech" }
          let title = !replying.isEmpty ? "当面对质" : node.label
          add(
            .speech, title, !replying.isEmpty ? "回应" : targets.isEmpty ? "发言" : "质疑", focus: focus,
            to: replying.isEmpty ? targets : [replying])
        default: break
        }
      } else if type == "death" && isNight {
        add(.dawn, dawnTitle, "昨夜出局", subject: "")
      } else if type == "death" && isVote {
        add(.tally, "放逐结果", "放逐出局", subject: "")
      } else if type == "fool" {
        add(.tally, "愚者翻牌", "免于放逐", subject: "", to: [seat])
      } else if type == "signup" {
        add(.phase, "上警报名", "竞选警长")
      } else if type == "sheriff" {
        let sheriff = state["sheriff"].text
        add(
          .tally, "竞选结果", sheriff.isEmpty ? "警徽流失" : "当选警长", subject: "",
          to: sheriff.isEmpty ? [] : [sheriff])
      } else if type == "system" {
        if isNight && row["dawn"].text == "no_others" {
          add(.dawn, dawnTitle, "昨夜没有其他玩家出局")
        } else if isNight && text.contains("平安夜") {
          add(.dawn, dawnTitle, "平安夜")
        } else if phase == "night" && state["phase"].text == "signup" {
          add(.dawn, dawnTitle, "竞选警长")
        } else if isVote && text.contains("平票加赛") {
          add(.tally, "票数相同", "平票加赛", to: state["pk"].strings)
        } else if isVote && text.contains("无人出局") {
          add(.tally, "投票结果", "无人出局")
        } else if state["phase"].text == "night" && text.contains("夜降临") {
          add(.dusk, "夜幕降临", "天黑请闭眼", night: true)
        }
      }
    }
    if node.line == nil {
      let next = state["phase"].text
      if !state["result"].text.isEmpty {
        shots.append(
          Self(
            .finish, "终局", day: day, text: state["win_reason"].text, outcome: state["result"].text,
            cutoff: end))
      } else if shots.isEmpty {
        let title =
          [
            "day_speech": "白天发言", "day_vote": state["election"].strings.isEmpty ? "放逐投票" : "警长投票",
            "night": "黑夜行动", "signup": "竞选警长", "dawn": "公布昨夜结果",
          ][next] ?? node.label
        shots.append(
          Self(
            .phase, title, day: max(1, state["day"].int), night: next == "night", text: node.label,
            cutoff: end))
      }
    }
    if shots.isEmpty { shots = [Self(.phase, node.label, day: day, cutoff: end)] }
    return (start, shots)
  }
}

@MainActor @Observable final class CouncilDirector {
  private(set) var beat = CouncilBeat(.opening, "黑夜行动", night: true)
  private(set) var shotID = 0
  // The room and journal observe these boundaries. Only the stage needs every tick.
  private(set) var reactionReady = false
  private(set) var complete = false
  private(set) var elapsed = 0.0 {
    didSet {
      let ready = elapsed >= beat.cueTime + 0.25
      let done = remaining.isEmpty && elapsed >= beat.duration
      if ready != reactionReady { reactionReady = ready }
      if done != complete { complete = done }
    }
  }
  private(set) var landed = false
  private(set) var cutoff = 0
  private(set) var before = Field()
  private var remaining = ArraySlice<CouncilBeat>()
  private var initialCutoff = 0
  private(set) var stillFrame = false
  private var script = [CouncilBeat]()
  var progress: Double { min(1, elapsed / beat.duration) }
  func load(
    log: [Field], nodes: [CouncilNode], index: Int, before: Field, after: Field, reveal: Bool,
    playing: Bool
  ) {
    self.before = before
    let plan = CouncilBeat.sequence(
      log, nodes: nodes, index: index, before: before, after: after, reveal: reveal)
    initialCutoff = plan.start
    script = plan.shots
    replay()
    if !playing {
      stillFrame = true
      beat = script.last!
      remaining = []
      elapsed = min(beat.duration, beat.cueTime + 0.32)
      landed = true
      cutoff = beat.cutoff
    }
  }
  func playLive(_ beats: [CouncilBeat], still: Bool = false) {
    guard let first = beats.first else { return }
    initialCutoff = 0
    script = beats
    if still, let last = beats.last {
      stillFrame = true
      remaining = []
      shotID &+= 1
      beat = last
      elapsed = min(last.duration, last.cueTime + 0.32)
      landed = true
      cutoff = last.cutoff
    } else {
      stillFrame = false
      remaining = beats.dropFirst()
      cutoff = 0
      begin(first)
    }
  }
  func clear() {
    stillFrame = false
    beat = CouncilBeat(.phase, "切换视角")
    script = []
    remaining = []
    cutoff = 0
    elapsed = 0
    landed = false
  }
  func replay() {
    guard let first = script.first else { return }
    stillFrame = false
    remaining = script.dropFirst()
    cutoff = initialCutoff
    begin(first)
  }
  // A seek previews the impact. Playing from it must still show the cast
  // and travel. An ordinary pause resumes on the exact animation frame.
  func resume() {
    if stillFrame { replay() }
  }
  private func begin(_ next: CouncilBeat) {
    shotID &+= 1
    beat = next
    elapsed = 0
    landed = next.hit == 0
    if landed { cutoff = next.cutoff }
  }
  func advance(seconds: Double) -> String? {
    elapsed = min(beat.duration, elapsed + max(0, seconds))
    if !landed && elapsed >= beat.cueTime {
      elapsed = min(elapsed, beat.cueTime + 0.32)
      landed = true
      cutoff = beat.cutoff
      return beat.kind.sound
    }
    if elapsed >= beat.duration, let next = remaining.popFirst() { begin(next) }
    return nil
  }
}
