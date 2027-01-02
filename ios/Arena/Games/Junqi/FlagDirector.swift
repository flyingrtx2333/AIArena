import Foundation
import Observation

enum FlagSample {
  // Never replace a live match or another recording that reused this ID.
  static func frames(_ match: Replay) -> [Field] {
    guard match.kind == .junqi, match.id == 2 else { return [] }
    let file = Field.load("junqi-2")
    let frames = file["frames"].rows
    guard file["id"].int == match.id, file["created"].int == match.created,
      frames.count - 1 == match.turns, frames.last?["state"]["result"].text.isEmpty == false
    else { return [] }
    return frames
  }
}

// Keep the server's cell numbers. Only drawing, hit tests and audio pan rotate.
struct FlagOrientation {
  private static let sides = ["A", "B", "C", "D"]
  private let turns: Int

  init(_ seat: String = "A") {
    turns = Self.sides.firstIndex(of: seat) ?? 0
  }

  func side(_ seat: String) -> String {
    guard let index = Self.sides.firstIndex(of: seat) else { return seat }
    return Self.sides[(index + 4 - turns) % 4]
  }

  func project(_ p: CGPoint) -> CGPoint {
    switch turns {
    case 1: CGPoint(x: p.y, y: -p.x)
    case 2: CGPoint(x: -p.x, y: -p.y)
    case 3: CGPoint(x: -p.y, y: p.x)
    default: p
    }
  }

  func point(_ index: Int) -> CGPoint {
    project(FlagArt.point(index))
  }
}

// A route and its trail share the same centerline, including the four
// quadratic bends that connect the armies' front rows.
struct FlagRoute {
  let cells: [Int]
  let distances: [CGFloat]
  let points: [CGPoint]
  var start: Int { cells[0] }
  var end: Int { cells[cells.count - 1] }
  var length: CGFloat { distances.last ?? 0 }
  static let bends = FlagMap.map["curves"].rows.map(\.numbers)
  static func control(_ i: Int, _ j: Int) -> CGPoint? {
    guard bends.contains([i, j]) || bends.contains([j, i]) else { return nil }
    let p = FlagMap.points[i]
    let q = FlagMap.points[j]
    return CGPoint(x: abs(p.x) > abs(q.x) ? p.x : q.x, y: abs(p.y) > abs(q.y) ? p.y : q.y)
  }

  init?(_ cells: [Int]) {
    guard (2...129).contains(cells.count), cells.allSatisfy(FlagMap.points.indices.contains),
      Set(cells).count == cells.count
    else { return nil }
    self.cells = cells
    var points = [FlagMap.points[cells[0]]]
    var distances: [CGFloat] = [0]
    func add(_ p: CGPoint) {
      let q = points[points.count - 1]
      distances.append(distances[distances.count - 1] + hypot(p.x - q.x, p.y - q.y))
      points.append(p)
    }
    for (i, j) in zip(cells, cells.dropFirst()) {
      let a = FlagMap.points[i]
      let b = FlagMap.points[j]
      if let c = Self.control(i, j) {
        for k in 1..<16 {
          let u = CGFloat(k) / 16
          let v = 1 - u
          add(
            CGPoint(
              x: v * v * a.x + 2 * v * u * c.x + u * u * b.x,
              y: v * v * a.y + 2 * v * u * c.y + u * u * b.y))
        }
      }
      add(b)
    }
    self.distances = distances
    self.points = points
  }

  func point(_ fraction: Double) -> CGPoint {
    let distance = min(1, max(0, fraction)) * length
    guard let j = distances.firstIndex(where: { $0 > distance }) else { return FlagMap.points[end] }
    let t = (distance - distances[j - 1]) / (distances[j] - distances[j - 1])
    let a = points[j - 1]
    let b = points[j]
    return CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
}

enum FlagImpact: String {
  case place, shelter, capture, rebuff, clash, blast, mine, defuse
  var label: String {
    switch self {
    case .place: FlagText.outcome("行军")
    case .shelter: FlagText.outcome("入营")
    case .capture: FlagText.outcome("攻克")
    case .rebuff: FlagText.outcome("失利")
    case .clash: FlagText.outcome("同归于尽")
    case .blast: FlagText.outcome("爆炸")
    case .mine: FlagText.outcome("触雷")
    case .defuse: FlagText.outcome("排雷")
    }
  }
}

enum FlagVision {
  static func piece(_ raw: String, _ players: Field, _ viewer: String) -> String {
    let seat = String(raw.prefix(1))
    if raw.isEmpty || viewer.isEmpty || seat == viewer
      || (raw.hasSuffix("旗") && players[seat]["revealed"].flag)
    {
      return raw
    }
    return seat + "?"
  }
  static func rank(_ piece: String) -> String {
    switch piece.dropFirst() {
    case "旗": gameText("军旗")
    case "?": gameText("暗子")
    default: gameText(String(piece.dropFirst()))
    }
  }
  static func name(_ piece: String) -> String {
    guard let army = FlagMap.names[String(piece.prefix(1))] else { return "" }
    return army + tr("", " ") + rank(piece)
  }
  static func location(_ index: Int) -> String {
    guard (0..<120).contains(index) else { return tr("中央", "Center") }
    let side = gameText(["南", "西", "北", "东"][index / 30])
    if FlagMap.camps.contains(index) { return side + tr("营", " camp") }
    if FlagMap.bases.contains(index) { return side + tr("本部", " HQ") }
    return side + tr("阵", " field")
  }
}

struct FlagMove {
  let route: FlagRoute
  let event: Field
  let attacker: String
  let defender: String
  let withdrawn: [Int: String]
  let travel: Double
  let seat: String
  let takesFlag: Bool
  let reveals: [String]
  let hold: Double
  var combat: Bool { !defender.isEmpty }
  var lead: Double { 0.16 }
  var hit: Double { lead + travel }
  var resultTime: Double { hit + hold }
  var highlight: String {
    let out = event["out"]
    return
      (out.keys.map { FlagText.loss($0, out[$0].text) }
      + reveals.map { FlagText.loss($0, "亮旗") }).joined(separator: " · ")
  }

  init?(before: Field, after: Field, viewer: String) {
    let e = after["log"][0]
    let board = before["board"].strings
    guard before["turn"].exists, after["turn"].int == before["turn"].int + 1,
      e["turn"].int == after["turn"].int, let r = FlagRoute(e["path"].numbers),
      board.count == 129, after["board"].strings.count == 129,
      FlagMap.names[e["seat"].text] != nil, board[r.start].hasPrefix(e["seat"].text)
    else { return nil }
    event = e
    route = r
    attacker = FlagVision.piece(board[r.start], before["players"], viewer)
    defender = FlagVision.piece(board[r.end], before["players"], viewer)
    // Elimination can remove an entire army away from the impact point.
    // Keep the same visibility rules as the last position for its exit.
    let out = Set(e["out"].keys)
    seat = e["seat"].text
    takesFlag = e["outcome"].text == "夺旗"
    reveals = e["reveal"].strings
    // Leave time for the last visual and audio cue, without an idle tail.
    if !reveals.isEmpty || !out.isEmpty || takesFlag { hold = 1.30 }
    else if defender.isEmpty { hold = 0.20 }
    else if attacker.hasSuffix("炸弹") || defender.hasSuffix("炸弹")
      || defender.hasSuffix("地雷") { hold = 1.05 }
    else { hold = 0.90 }
    var pieces: [Int: String] = [:]
    if !out.isEmpty {
      for (i, piece) in board.enumerated()
      where i != r.start && i != r.end && out.contains(String(piece.prefix(1))) {
        pieces[i] = FlagVision.piece(piece, before["players"], viewer)
      }
    }
    withdrawn = pieces
    // Allow long rail journeys more time, independent of hidden ranks.
    travel = min(1.22, 0.30 + 0.086 * r.length)
  }

  var impact: FlagImpact {
    if !combat { return FlagMap.camps.contains(route.end) ? .shelter : .place }
    if attacker.hasSuffix("炸弹") || defender.hasSuffix("炸弹") { return .blast }
    if defender.hasSuffix("地雷") { return event["outcome"].text == "攻克" ? .defuse : .mine }
    switch event["outcome"].text {
    case "同归于尽": return .clash
    case "失利": return .rebuff
    default: return .capture
    }
  }
  var target: String { combat ? FlagVision.name(defender) : FlagVision.location(route.end) }
  var caption: String { "\(FlagVision.name(attacker)) → \(target)" }
  var verdict: String {
    if takesFlag { return FlagText.outcome("夺旗") }
    if impact == .blast { return tr("爆炸 · 同归于尽", "Blast · Both lost") }
    return impact.label
  }
}

enum FlagPhase { case deploy, mines, force, march, play }

// Only this clock commits the visible board, log, counts and revealed flags.
// The network frame is retained separately for seeking and finishing a round.
@MainActor @Observable final class FlagDirector {
  private(set) var before = Field()
  private(set) var after = Field()
  private(set) var opening = Field()
  private(set) var move: FlagMove?
  private(set) var elapsed = 0.0
  private(set) var landed = true
  private(set) var complete = true
  private(set) var phase = FlagPhase.play
  private(set) var viewer = ""
  private(set) var duration = 0.0
  var single = false
  var round: [Field] = []
  var reviewing = false
  private(set) var reviewingRoom = false
  private var pending = [Field]()
  private var recent = [Field]()
  private(set) var historyGap = false
  var canReviewRoom: Bool { complete && recent.count > 1 && !reviewingRoom }
  var state: Field { landed ? after : before }

  func setOpening(_ frame: Field) {
    if frame["board"].strings.count == 129 && frame["turn"].int == 0 { opening = frame }
  }

  func watch(as seat: String) {
    viewer = seat
    move = FlagMove(before: before, after: after, viewer: viewer)
  }

  func load(_ prior: Field, _ next: Field, animate: Bool, tour: Bool = false) {
    before = prior
    after = next
    if next["turn"].int == 0 { opening = next }
    move = FlagMove(before: prior, after: next, viewer: viewer)
    phase = .play
    if next["turn"].int == 0 && animate {
      phase = tour ? .deploy : .march
    }
    if let move {
      duration =
        move.resultTime + (!next["result"].text.isEmpty ? 2.45 : move.highlight.isEmpty ? 0 : 0.9)
    } else {
      duration = phase == .deploy ? 1.34 : phase == .march ? 1.18 : 0
      if animate && next["log"][0]["outcome"].text == "投降" { duration = 0.65 }
    }
    elapsed = animate ? 0 : duration
    complete = elapsed >= duration
    landed = complete || move == nil
  }

  // 'after' is the current animation's endpoint. Always append relative to
  // the newest confirmed board, even if more polls arrive before impact.
  func receive(_ snapshot: Field, seat: String, animate: Bool) {
    let prior = pending.last ?? after
    let start = prior["turn"].int
    let end = snapshot["turn"].int
    let sameSeat = viewer == seat && FlagMap.names[seat] != nil
    let sameGame = sameSeat && prior["turn"].exists && snapshot["turn"].exists
    if sameGame && end < start && snapshot["phase"].text != "deploy" { return }
    if sameGame && start == end && prior["phase"].text == snapshot["phase"].text {
      if pending.isEmpty { after = snapshot } else { pending[pending.count - 1] = snapshot }
      if !recent.isEmpty { recent[recent.count - 1] = snapshot }
      return
    }
    viewer = seat
    let continuing = sameGame && animate && end > start && prior["phase"].text != "deploy"
    if continuing {
      let steps: [Field]?
      if end == start + 1 {
        steps = [snapshot]
      } else {
        steps = FlagRoomSteps.between(prior, snapshot, seat: seat)
      }
      if let steps {
        historyGap = false
        recent = Array((recent + steps).suffix(5))
        pending.append(contentsOf: steps)
        if complete { nextRoomMove() }
        return
      }
    }
    // Never guess a missing position. A seat change or a new table clears
    // history, and an incomplete public log resynchronizes to the real board.
    historyGap = continuing
    reviewingRoom = false
    pending.removeAll()
    recent = snapshot["turn"].exists ? [snapshot] : []
    load(Field(), snapshot, animate: false)
  }

  private func nextRoomMove() {
    while complete && !pending.isEmpty {
      let next = pending.removeFirst()
      load(after, next, animate: true)
    }
    if complete { reviewingRoom = false }
  }

  func reviewRoomMoves() {
    guard canReviewRoom else { return }
    reviewingRoom = true
    // A round can be shorter than four moves after an army is eliminated.
    let first = recent.indices.dropFirst().last { recent[$0]["log"][0]["seat"].text == viewer } ?? 1
    pending = Array(recent[first...])
    load(Field(), recent[first - 1], animate: false)
    nextRoomMove()
  }

  func returnToRoom() {
    guard reviewingRoom, let live = recent.last else { return }
    reviewingRoom = false
    pending.removeAll()
    load(Field(), live, animate: false)
  }

  func play(_ cue: String, on audio: ReplayAudio, orientation: FlagOrientation = .init(),
            cell: Int? = nil) {
    let travelling = cue == "slide" || cue == "rail"
    let source = cell ?? (travelling || cue == "pick" ? move?.route.start : move?.route.end)
    let pan = source.map { Float(orientation.project(FlagMap.points[$0]).x / 14) } ?? 0
    let volume: Float = cue == "pick" ? 0.78 : travelling || cue == "shelter" ? 0.24 : 0.45
    audio.play(.init(0, cue, pan), volume: volume, reuse: true)
  }

  func skipTour() {
    phase = .march
    duration = 1.18
    elapsed = 0
    complete = false
  }

  func pauseAtOpening() {
    guard phase != .play else { return }
    phase = .play
    elapsed = duration
    complete = true
  }

  func advance(_ seconds: Double, pickedBy localSeat: String? = nil) -> [String] {
    guard !complete, seconds > 0 else { return [] }
    let old = elapsed
    elapsed = min(duration, elapsed + seconds)
    func crosses(_ mark: Double) -> Bool { old <= mark && elapsed > mark }
    var cues: [String] = []
    if phase == .deploy && old == 0 { cues.append("deploy") }
    if phase == .march && old == 0 { cues.append("march") }
    if let move {
      // The player already heard the lift on selection, before the server replied.
      if old == 0 && move.seat != localSeat { cues.append("pick") }
      if crosses(move.lead) { cues.append(move.route.cells.count > 2 ? "rail" : "slide") }
      if !landed && elapsed >= move.hit {
        landed = true
        cues.append(move.impact.rawValue)
      }
      if crosses(move.hit + 0.30) && !move.reveals.isEmpty {
        cues.append("warning")
      }
      if crosses(move.hit + 0.68) && (move.takesFlag || !move.reveals.isEmpty) {
        cues.append("flag")
      }
      if crosses(move.resultTime) && !after["result"].text.isEmpty {
        let winner = after["winner"].text
        cues.append(
          winner.isEmpty
            ? "march"
            : viewer.isEmpty || winner.split(separator: ",").contains(Substring(viewer))
              ? "victory" : "defeat")
      }
    }
    if elapsed >= duration {
      switch phase {
      case .deploy, .mines:
        phase = phase == .deploy ? .mines : .force
        elapsed = 0
        duration = 4.8
      case .force: skipTour()
      case .march, .play:
        phase = .play
        complete = true
        nextRoomMove()
      }
    }
    return cues
  }
}
