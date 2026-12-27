import Foundation
import Observation

// The public frame APIs have different state and event shapes.
struct Field {
  private let value: Any?
  init(_ value: Any? = nil) { self.value = value }
  var exists: Bool { value != nil && !(value is NSNull) }
  var strings: [String] { value as? [String] ?? [] }
  var numbers: [Int] { value as? [Int] ?? [] }
  var keys: [String] { (value as? [String: Any])?.keys.sorted() ?? [] }
  var rows: [Self] { (value as? [Any])?.map { Field($0) } ?? [] }
  var text: String { value as? String ?? "" }
  var int: Int { (value as? NSNumber)?.intValue ?? 0 }
  var double: Double { (value as? NSNumber)?.doubleValue ?? 0 }
  var flag: Bool { value as? Bool ?? false }
  subscript(key: String) -> Self { Field((value as? [String: Any])?[key]) }
  subscript(i: Int) -> Self {
    guard let a = value as? [Any], a.indices.contains(i) else { return Field() }
    return Field(a[i])
  }
  static func load(_ name: String) -> Self {
    guard let url = Bundle.main.url(forResource: name, withExtension: "json"),
      let data = try? Data(contentsOf: url)
    else { return Field() }
    return Field(try? JSONSerialization.jsonObject(with: data))
  }
}

actor MatchService {
  static let shared = MatchService()
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = 12
    config.timeoutIntervalForResource = 24
    return URLSession(configuration: config)
  }()
  private var cache: [String: Field] = [:]
  private var order: [String] = []

  func read(_ game: Game, _ path: String, post: [String: Any]? = nil, cacheKey: String? = nil)
    async throws -> Field
  {
    if let key = cacheKey, let hit = cache[key] { return hit }
    let path = "/api/" + (game == .starorbit ? "" : "games/\(game.id)/") + path
    guard let url = URL(string: path, relativeTo: Hub.origin)?.absoluteURL else {
      throw ArenaError.invalid
    }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let post {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(Hub.origin.absoluteString, forHTTPHeaderField: "Origin")
      request.httpBody = try JSONSerialization.data(withJSONObject: post)
    }
    let (data, response) = try await send(request)
    guard (response as? HTTPURLResponse)?.statusCode == 200, response.url?.host == Hub.origin.host,
      data.count < 16_000_000
    else { throw ArenaError.missing }
    let value = Field(try JSONSerialization.jsonObject(with: data))
    if let key = cacheKey, value["state"].exists {
      if cache[key] == nil { order.append(key) }
      cache[key] = value
      if order.count > 96 { cache[order.removeFirst()] = nil }
    }
    return value
  }
  private func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
    var retries = request.httpMethod == "GET" ? 2 : 0
    while true {
      do {
        try Task.checkCancellation()
        let result = try await session.data(for: request)
        if retries > 0, let response = result.1 as? HTTPURLResponse,
          [502, 503, 504].contains(response.statusCode)
        {
          retries -= 1
          try await Task.sleep(for: .milliseconds(500))
          continue
        }
        return result
      } catch let failure as URLError
        where retries > 0
        && [
          .networkConnectionLost, .cannotConnectToHost, .secureConnectionFailed, .timedOut,
          .dnsLookupFailed,
        ].contains(failure.code)
      {
        // A new handshake may succeed. Keep system certificate validation
        // and never replay a move, session creation or other POST.
        try await Task.sleep(for: .milliseconds(retries == 2 ? 300 : 900))
        retries -= 1
      }
    }
  }
}

struct CouncilNode {
  let turn: Int
  let line: Int?
  let label: String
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
          if row["text"].text.contains("毒杀") { poison = false } else { heal = false }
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

@MainActor @Observable final class Spectator {
  let route: StageRoute
  let library: Library
  let game: Game
  var match: Replay?
  var frame = Field()
  var state: Field { frame["state"].exists ? frame["state"] : frame }
  var seats: [String] { game == .starorbit ? state["nations"].keys : state["seats"].strings }
  var position = 0
  var last = 0
  var playing = false {
    didSet { if !playing { silence() } }
  }
  let flagsStage = FlagDirector()
  let round = RoundPlayback()
  let audio = ReplayAudio()
  var autoCamera = true
  var reducedMotion = false
  var directed: Bool { autoCamera && !reducedMotion }
  var roundGame: Bool { ![.junqi, .mafia, .tank].contains(game) && !practice }
  var progress: Double { reducedMotion ? 1 : round.progress }
  var suspended = false

  private func silence() {
    councilAudio.pause()
    audio.pause()
  }
  func switchArmy(_ viewer: String) {
    silence()
    flagsStage.watch(as: viewer)
  }
  var speed = 1.0
  var live = false
  var busy = false
  var error = false
  var ready: Bool { state["turn"].exists }
  var practice: Bool { route.practice }
  var nodes: [CouncilNode] = []
  var journal: [Field] = []
  var reveal = true
  let director = CouncilDirector()
  let councilAudio = CouncilAudio()
  private var councilSingle = false
  var seed = Int.random(in: 1...999999)
  var setup = false
  var legal = Field()
  var choices = Field()
  var moves = ""
  func effect(_ name: String) {
    guard game == .junqi, library.sound else { return }
    var pan: Float = 0
    if let r = flagsStage.move?.route {
      pan = Float(FlagMap.points[["slide", "rail"].contains(name) ? r.start : r.end].x / 14)
    }
    audio.play(
      .init(0, name, pan), volume: ["slide", "rail", "shelter"].contains(name) ? 0.24 : 0.45)
  }
  func mute() {
    library.sound.toggle()
    if !library.sound {
      silence()
      councilAudio.stop()
      audio.stop()
    }
  }
  private func advanceFlags(_ delta: Double) {
    for cue in flagsStage.advance(min(0.09, delta) * speed) { effect(cue) }
  }
  func runFlagClock() async {
    var prev = ProcessInfo.processInfo.systemUptime
    var polling = 0.0
    while !Task.isCancelled && playing {
      do { try await Task.sleep(for: .milliseconds(flagsStage.complete ? 65 : 16)) } catch {
        return
      }
      let now = ProcessInfo.processInfo.systemUptime
      let delta = now - prev
      prev = now
      guard playing, !busy, !suspended else { continue }
      if library.sound {
        let state = flagsStage.state
        let siege =
          seats.contains {
            !state["players"][$0]["alive"].flag || state["players"][$0]["revealed"].flag
          }
          || state["turn"].int >= state["max_turns"].int * 3 / 4
        let theme =
          flagsStage.phase != .play ? "flags-council" : siege ? "flags-siege" : "flags-strategy"
        audio.score(state["result"].text.isEmpty ? theme : "")
      }
      if !flagsStage.complete {
        advanceFlags(delta)
      } else if flagsStage.single || (position == last && !live) {
        flagsStage.single = false
        playing = false
      } else if position < last {
        tick()
      } else {
        polling += delta
        if polling >= 4 {
          polling = 0
          tick()
        }
      }
    }
  }

  func runRoundClock() async {
    var lastTime = ProcessInfo.processInfo.systemUptime
    var polling = 0.0
    var tail = 0.0
    while !Task.isCancelled && playing {
      do { try await Task.sleep(for: .milliseconds(round.complete ? 50 : 16)) } catch { return }
      let now = ProcessInfo.processInfo.systemUptime
      let delta = min(0.22, now - lastTime)
      lastTime = now
      guard playing, !busy, ready, !suspended else { continue }
      if !round.complete {
        tail = 0
        let rate = round.film && directed ? min(2, speed) : speed
        for cue in round.advance(delta * rate) where library.sound { audio.play(cue) }
      } else if round.single || (position == last && !live) {
        tail += delta
        if !audio.playing || tail >= 1.2 {
          round.single = false
          playing = false
        }
      } else if position < last {
        tick()
      } else {
        polling += delta
        if polling >= 4 {
          polling = 0
          tick()
        }
      }
    }
  }

  func replayMove() {
    guard game == .junqi, !practice, !busy, flagsStage.move != nil else { return }
    silence()
    flagsStage.single = true
    flagsStage.load(flagsStage.before, state, animate: true)
    playing = true
  }
  func stepForward() {
    if game == .mafia {
      guard position < last else { return }
      seek(position + 1, play: true)
      councilSingle = true
      return
    }
    if game != .junqi {
      guard !busy, position < last else { return }
      seek(position + 1, play: true)
      round.single = true
      return
    }
    guard position < last else { return }
    seek(position + 1, play: true)
    flagsStage.single = true
  }
  private var token = ""
  private var demo: [Field] = []
  private var job: Task<Void, Never>?
  @ObservationIgnored private var upcoming: (turn: Int, task: Task<Void, Never>)?
  var node: CouncilNode {
    nodes.indices.contains(position)
      ? nodes[position] : CouncilNode(turn: position, line: nil, label: "")
  }
  var lines: [Field] {
    journal.prefix(director.cutoff).filter { CouncilNode.visible($0, reveal) }
  }
  var councilPlayers: Field { director.before["players"] }
  func councilAlive(_ seat: String) -> Bool {
    guard councilPlayers[seat]["alive"].flag else { return false }
    return !lines.contains { line in
      line["turn"].int == node.turn && ["death", "hunter"].contains(line["type"].text)
        && line["target"].text.split(separator: ",").contains(Substring(seat))
    }
  }
  func replayAction() {
    guard game == .mafia, !busy else { return }
    councilAudio.pause()
    councilSingle = false
    director.replay()
    playing = true
  }
  func runCouncilClock() async {
    director.resume()
    var previous = ProcessInfo.processInfo.systemUptime
    var polling = 0.0
    while playing && !Task.isCancelled {
      do { try await Task.sleep(for: .milliseconds(32)) } catch { return }
      let now = ProcessInfo.processInfo.systemUptime
      // Include render time on slow frames. A long interruption still must
      // leave enough frames to see the next impact instead of skipping it.
      let delta = min(0.45, now - previous)
      previous = now
      guard playing, !busy, !suspended, ready else { continue }
      if !director.complete {
        if library.sound { councilAudio.update(director, speed: speed) }
        // Even at 4×, leave enough time for the short host cue to finish.
        let rate = director.beat.transition ? min(speed, 2) : speed
        if let clip = director.advance(seconds: delta * rate), library.sound {
          councilAudio.impact(clip, on: director.beat)
        }
      } else if councilSingle {
        councilSingle = false
        playing = false
      } else if position < last {
        tick()
      } else if live {
        polling += delta
        if polling >= 4 {
          polling = 0
          tick()
        }
      } else {
        playing = false
      }
    }
  }
  var accentName: [String] {
    game == .tiandao
      ? ["deepseek", "claude", "gpt", "gemini"] : ["deepseek", "grok", "gpt", "gemini"]
  }
  func model(_ seat: String) -> String {
    if match == nil && [.mystery, .sanguo].contains(game) { return seat }
    let list = match?.players ?? accentName
    if let i = seats.firstIndex(of: seat), list.indices.contains(i) { return list[i] }
    return seat
  }
  func name(_ seat: String) -> String {
    let raw = model(seat)
    if Hub.isMiMo(Hub.shortName(raw)) { return "MiMo" }
    let labels = [
      "hy4": tr("混元四", "HY4"), "qwen": tr("千问", "Qwen"), "gpt": "GPT", "deepseek": "DeepSeek",
      "gemini": "Gemini",
      "grok": "Grok", "glm": tr("智谱", "GLM"), "doubao": tr("豆包", "Doubao"), "kimi": "Kimi",
      "nemotron": "Nemotron",
      "claude": "Claude",
    ]
    return labels.first { raw.lowercased().hasPrefix($0.key) }?.value ?? Hub.label(raw)
  }
  init(_ route: StageRoute, _ library: Library) {
    self.route = route
    self.library = library
    game = route.game ?? .tank
    match = route.replay
    if game == .junqi && route.practice { flagsStage.watch(as: "A") }
  }
  private func run(_ action: @escaping @MainActor () async throws -> Void) {
    job?.cancel()
    busy = true
    error = false
    job = Task {
      do { try await action() } catch {
        if !Task.isCancelled {
          self.error = true
          self.playing = false
        }
      }
      if !Task.isCancelled {
        self.busy = false
        self.job = nil
      }
    }
  }
  func stop() {
    job?.cancel()
    upcoming?.task.cancel()
    upcoming = nil
    councilAudio.stop()
    audio.stop()
    silence()
    playing = false
    busy = false
  }
  func begin() {
    run { [self] in
      if practice {
        if game == .junqi { try await flags(token.isEmpty ? "new" : "resume") }
        if game == .tycoon { try await trade(moves) }
        if game == .sanguo { try await cards(token.isEmpty ? "new" : "resume") }
        return
      }
      if match == nil && !route.demo {
        live = true
        try await refreshLive()
      } else if match == nil && [.mystery, .sanguo].contains(game) {
        demo = Field.load(game.id + "-demo").rows
        guard !demo.isEmpty else { throw ArenaError.invalid }
        last = demo.count - 1
      } else if match == nil && game == .tiandao {
        do { demo = try await MatchService.shared.read(game, "demo?seed=\(seed)").rows } catch {
          try Task.checkCancellation()
          demo = Field.load("summit-1").rows
        }
        guard !demo.isEmpty else { throw ArenaError.invalid }
        last = demo.count - 1
      } else if let match {
        last = match.turns
        if game == .mafia {
          if route.start == 0 && match.turns > 0 {
            // The opening frame does not depend on the final journal's node index.
            async let opening = fetch(0)
            try await council()
            _ = try await opening
          } else {
            try await council()
          }
        }
        if game == .junqi && !live { demo = FlagSample.frames(match) }
      } else {
        throw ArenaError.missing
      }
      let start =
        ready
        ? position
        : live
          ? last : route.paused ? min(last, route.start) : route.start >= last ? 0 : route.start
      playing = !suspended && !route.paused && (start == 0 || live || game == .mafia || roundGame)
      try await display(start)
    }
  }
  private func refreshLive() async throws {
    let status = try await MatchService.shared.read(game, "status")
    let id = match?.id ?? status["id"].int
    guard let m = status["matches"].rows.first(where: { $0["id"].int == id }) else {
      throw ArenaError.missing
    }
    let config = m["config"]
    let seats = config["seats"].strings.isEmpty ? config["models"].keys : config["seats"].strings
    let replay = Replay(
      game: game.id, id: id, created: m["created"].int, turns: m["latest"].int,
      players: seats.map { Hub.shortName(config["models"][$0].text) })
    let changed = match?.turns != replay.turns
    let wasLive = live
    match = replay
    live =
      (status["busy"].flag || status["running"].flag) && id == status["id"].int
      && (game == .starorbit ? m["result"]["reason"].text : m["result"].text).isEmpty
    if changed || (wasLive && !live) {
      last = replay.turns
      if game == .mafia { try await council() }
    }
  }
  private func fetch(_ turn: Int) async throws -> Field {
    if demo.indices.contains(turn) { return demo[turn] }
    guard let match else { throw ArenaError.missing }
    if let upcoming, upcoming.turn == turn {
      await upcoming.task.value
      try Task.checkCancellation()
    }
    let f = try await MatchService.shared.read(
      game, "frame?id=\(match.id)&turn=\(turn)", cacheKey: "\(match.key)-\(turn)")
    guard f["state"]["turn"].exists, f["state"]["turn"].int == turn else {
      throw ArenaError.invalid
    }
    return f
  }
  // Only warm one public frame. It stays in the normal replay cache and
  // does not move the visible journal or the saved position.
  private func prepareNextTurn(after turn: Int) {
    guard demo.isEmpty, let match, turn + 1 <= match.turns, upcoming?.turn != turn + 1 else {
      return
    }
    upcoming?.task.cancel()
    let next = turn + 1
    upcoming = (
      next,
      Task {
        _ = try? await MatchService.shared.read(
          game, "frame?id=\(match.id)&turn=\(next)", cacheKey: "\(match.key)-\(next)")
      }
    )
  }
  private func council() async throws {
    guard let match, (0...5000).contains(match.turns) else { throw ArenaError.invalid }
    let end = try await fetch(match.turns)
    journal = end["state"]["log"].rows
    nodes = CouncilNode.timeline(journal, match.turns, reveal: reveal)
    last = nodes.count - 1
    if !live {
      library.rememberEnd(
        match,
        end: reveal ? last : CouncilNode.timeline(journal, match.turns, reveal: true).count - 1)
    }
  }
  var canonicalPosition: Int {
    guard game == .mafia, !reveal, let match, nodes.indices.contains(position) else {
      return position
    }
    return CouncilNode.timeline(journal, match.turns, reveal: true).firstIndex {
      $0.line == node.line && $0.turn == node.turn
    } ?? position
  }
  func flipPerspective() {
    let old = node
    playing = false
    director.clear()
    reveal.toggle()
    nodes = CouncilNode.timeline(journal, match?.turns ?? 0, reveal: reveal)
    last = nodes.count - 1
    let newIndex =
      nodes.lastIndex { n in
        n.turn < old.turn || (n.turn == old.turn && (n.line ?? Int.max) <= (old.line ?? Int.max))
      } ?? 0
    seek(newIndex)
  }
  private func display(_ index: Int) async throws {
    let i = min(last, max(0, index))
    let t = nodes.indices.contains(i) ? nodes[i].turn - (nodes[i].line == nil ? 0 : 1) : i
    let newFrame = try await fetch(t)
    if game == .mafia {
      let turn = nodes[i].turn
      let before = t == max(turn - 1, 0) ? newFrame : try await fetch(turn - 1)
      let after = t == turn ? newFrame : try await fetch(turn)
      try Task.checkCancellation()
      director.load(
        log: journal, nodes: nodes, index: i, before: before["state"], after: after, reveal: reveal,
        playing: playing)
      prepareNextTurn(after: turn)
    }
    if game == .junqi {
      guard newFrame["state"]["board"].strings.count == 129 else { throw ArenaError.invalid }
      let previous: Field
      if i == 0 {
        previous = Field()
      } else if ready && position == i - 1 {
        previous = state
      } else {
        previous = try await fetch(i - 1)["state"]
      }
      try Task.checkCancellation()
      if i > 0 && !flagsStage.opening["turn"].exists && !live {
        if i == 1 {
          flagsStage.setOpening(previous)
        } else if let opening = try? await fetch(0) {
          flagsStage.setOpening(opening["state"])
        }
        try Task.checkCancellation()
      }
      flagsStage.load(
        previous, newFrame["state"], animate: playing && (!live || ready), tour: !ready && !live)
      prepareNextTurn(after: i)
    }
    try Task.checkCancellation()
    if roundGame {
      var previous = Field()
      if i > 0 && ready && position == i - 1 {
        previous = state
      } else if i > 0 && playing && (!live || ready) {
        previous = try await fetch(i - 1)["state"]
      }
      try Task.checkCancellation()
      let film =
        game == .tiandao && SummitFilm.matches(newFrame, models: match?.players ?? accentName)
      round.load(
        game, previous: previous, frame: newFrame, film: film, animate: playing && (!live || ready))
      prepareNextTurn(after: i)
    }
    frame = newFrame
    position = i
    if let match { library.save(match, turn: canonicalPosition) }

  }
  func seek(_ index: Int, play: Bool = false) {
    if game == .mafia { councilSingle = false }
    if roundGame {
      round.single = false
      if !play || index != position + 1 { audio.pause() }
    }
    if game == .junqi {
      flagsStage.single = false
      if !play || index != position + 1 { silence() }
    }
    playing = play
    run { [self] in try await display(index) }
  }
  func tick() {
    guard playing && !busy else { return }
    if live && position == last {
      run { [self] in
        let old = position
        try await refreshLive()
        let sequential = game == .mafia || game == .junqi || roundGame
        if sequential && old == last {
          if !live { playing = false }
          return
        }
        try await display(sequential ? old + 1 : last)
      }
    } else {
      seek(position + 1, play: true)
    }
  }
  func watchSummit() {
    guard route.demo && game == .tiandao else { return }
    stop()
    seed = 1
    run { [self] in
      let frames = Field.load("summit-1").rows
      try Task.checkCancellation()
      guard frames.indices.contains(10) else { throw ArenaError.invalid }
      demo = frames
      last = frames.count - 1
      round.single = false
      playing = !suspended
      try await display(10)
    }
  }
  func restart() {
    stop()
    token = ""
    moves = ""
    round.single = false
    seed = Int.random(in: 1...999999)
    frame = Field()
    position = 0
    begin()
  }
  func deploy(_ pieces: [String]) { run { [self] in try await flags("start", ["pieces": pieces]) } }
  func move(_ src: Int, _ dst: Int) {
    run { [self] in try await flags("move", ["move": [src, dst]]) }
  }
  private func flags(_ action: String, _ extra: [String: Any] = [:]) async throws {
    var body: [String: Any] = ["action": action, "turn": state["turn"].int, "token": token]
    body.merge(extra) { _, new in new }
    let result = try await MatchService.shared.read(game, "practice", post: body)
    try Task.checkCancellation()
    guard let end = result["frames"].rows.last, end["board"].rows.count == 129 else {
      throw ArenaError.invalid
    }
    token = result["token"].text
    setup = result["setup"].flag
    legal = Field()
    let frames = result["frames"].rows
    if action == "move" || action == "continue" {
      if action == "move" { flagsStage.round = [state] }
      flagsStage.round.append(contentsOf: frames)
      try await playFlags(frames)
    } else {
      flagsStage.round = []
      flagsStage.load(Field(), end, animate: action == "start")
      frame = end
      position = end["turn"].int
      if action == "new" { effect("deploy") }
      if action == "start" { try await finishFlagAnimation() }
    }
    legal = result["legal"]
    if !setup && end["active"].text != "A" && end["result"].text.isEmpty {
      try await flags("continue")
    }
  }
  private func finishFlagAnimation() async throws {
    var prev = ProcessInfo.processInfo.systemUptime
    while !flagsStage.complete {
      try await Task.sleep(for: .milliseconds(16))
      let now = ProcessInfo.processInfo.systemUptime
      if !suspended { advanceFlags(now - prev) }
      prev = now
    }
  }
  private func playFlags(_ frames: [Field]) async throws {
    for next in frames {
      try Task.checkCancellation()
      guard next["board"].strings.count == 129 else { throw ArenaError.invalid }
      flagsStage.load(state, next, animate: true)
      frame = next
      position = next["turn"].int
      try await finishFlagAnimation()
    }
  }
  func reviewRound() {
    guard practice, game == .junqi, !busy, let start = flagsStage.round.first else { return }
    run { [self] in
      let final = state
      flagsStage.reviewing = true
      defer {
        flagsStage.reviewing = false
        if !Task.isCancelled {
          frame = final
          position = final["turn"].int
        }
      }
      frame = start
      try await playFlags(Array(flagsStage.round.dropFirst()))
    }
  }
  func deal(_ hero: String, _ role: String) {
    run { [self] in
      var options = ["hero": hero]
      if !role.isEmpty { options["role"] = role }
      try await cards("new", options)
    }
  }
  func playCard(_ key: String) {
    guard practice, game == .sanguo, !busy, choices[key].exists else { return }
    run { [self] in try await cards("move", ["choice": key]) }
  }
  private func cards(_ action: String, _ options: [String: String] = [:]) async throws {
    var body: [String: Any] = ["action": action, "turn": state["turn"].int, "token": token]
    for (key, value) in options { body[key] = value }
    let result = try await MatchService.shared.read(game, "practice", post: body)
    try Task.checkCancellation()
    let frames = result["frames"].rows
    guard !result["token"].text.isEmpty, frames.last?["players"]["A"]["hand"].exists == true else {
      throw ArenaError.invalid
    }
    token = result["token"].text
    choices = Field()
    try await animate(frames)
    choices = result["moves"]
  }
  func choose(_ choice: String) { run { [self] in try await trade(moves + choice) } }
  private func trade(_ history: String) async throws {
    let result = try await MatchService.shared.read(game, "practice?seed=\(seed)&moves=\(history)")
    try Task.checkCancellation()
    guard result["frames"].rows.last?["state"]["board"].exists == true else {
      throw ArenaError.invalid
    }
    choices = result["choices"]
    moves = history
    try await animate(result["frames"].rows)
  }
  private func animate(_ frames: [Field]) async throws {
    for (i, f) in frames.enumerated() {
      try Task.checkCancellation()
      frame = f
      position = state["turn"].int
      if i + 1 < frames.count { try await Task.sleep(for: .seconds(0.48 / speed)) }
    }
  }
}
