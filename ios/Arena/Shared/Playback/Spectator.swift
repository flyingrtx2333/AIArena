import Foundation
import Observation

@MainActor @Observable final class Spectator {
  let route: StageRoute
  let library: Library
  let archive: FlagArchive?
  var first: Int { archive?.replay.first ?? 0 }
  private var previousChat = Field()
  var flagChat: Field { archive != nil && !flagsStage.landed ? previousChat : frame["chat"] }
  let game: Game
  var match: Replay?
  var frame = Field()
  var state: Field { frame["state"].exists ? frame["state"] : frame }
  var seats: [String] {
    if let archive { return archive.replay.seats.keys }
    return game == .starorbit ? state["nations"].keys : state["seats"].strings
  }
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
  var failure: String?
  var error: Bool { failure != nil }
  var ready: Bool { state["turn"].exists }
  var practice: Bool { route.practice }
  var activeFlagPractice: Bool {
    game == .junqi && practice && ready && !setup && state["result"].text.isEmpty
  }
  var nodes: [CouncilNode] = []
  var journal: [Field] = []
  var reveal = true
  let director = CouncilDirector()
  let councilAudio = CouncilAudio()
  private var councilSingle = false
  // A public view can project a private node onto an earlier visible one.
  // Keep the full timeline position until the viewer actually moves.
  private var projectedCouncilPosition: Int?
  var seed = Int.random(in: 1...999999)
  var setup = false
  var legal = Field()
  var choices = Field()
  var moves = ""
  func effect(_ name: String, cell: Int? = nil) {
    guard game == .junqi, library.sound else { return }
    flagsStage.play(name, on: audio, cell: cell)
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
    let localSeat = practice && !flagsStage.reviewing ? "A" : nil
    for cue in flagsStage.advance(min(0.09, delta) * speed, pickedBy: localSeat) { effect(cue) }
  }
  func runFlagClock() async {
    var polling = 0.0
    var scoreKey: (Int, FlagPhase, Bool, String)?
    var music = ""
    await GameFrameClock.run(while: { playing }, reduced: { reducedMotion },
      idle: { busy || suspended || (flagsStage.complete && live && position == last) }
    ) { delta in
      guard !busy, !suspended else { return }
      let key = (position, flagsStage.phase, flagsStage.landed, flagsStage.viewer)
      if library.sound, scoreKey.map({ $0 != key }) ?? true {
        scoreKey = key
        let state = flagsStage.state
        let siege =
          seats.contains {
            !state["players"][$0]["alive"].flag || state["players"][$0]["revealed"].flag
          }
          || state["turn"].int >= state["max_turns"].int * 3 / 4
        let theme =
          flagsStage.phase != .play ? "flags-council" : siege ? "flags-siege" : "flags-strategy"
        music = state["result"].text.isEmpty ? theme : ""
      }
      if library.sound { audio.score(music) }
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
    var polling = 0.0
    var tail = 0.0
    func step(_ elapsed: Double) {
      guard playing, !busy, ready, !suspended else { return }
      let delta = min(0.22, elapsed)
      if !round.complete {
        tail = 0
        for cue in round.advance(delta * speed) where library.sound { audio.play(cue) }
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
    if game == .tetris {
      await GameFrameClock.run(while: { playing }, reduced: { reducedMotion },
        idle: { busy || suspended || (round.complete && live && position == last) }, step: step)
    } else {
      var lastTime = ProcessInfo.processInfo.systemUptime
      while !Task.isCancelled && playing {
        do { try await Task.sleep(for: .milliseconds(round.complete ? 50 : 16)) } catch { return }
        let now = ProcessInfo.processInfo.systemUptime
        step(now - lastTime)
        lastTime = now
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
  @ObservationIgnored private let flagBuffer = FlagFrameBuffer()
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
    var polling = 0.0
    await GameFrameClock.run(while: { playing }, reduced: { reducedMotion },
      idle: { busy || suspended || (director.complete && live && position == last) }
    ) { elapsed in
      guard !busy, !suspended, ready else { return }
      let delta = min(0.45, elapsed)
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
  let accentName = ["deepseek", "grok", "gpt", "gemini"]
  func model(_ seat: String) -> String {
    if let archive { return archive.replay.seats[seat]["model"].text }
    if match == nil && game == .mystery { return seat }
    let list = match?.players ?? accentName
    if let i = seats.firstIndex(of: seat), list.indices.contains(i) { return list[i] }
    return seat
  }
  // The board redraws throughout a move. Recast only on a lineup change.
  @ObservationIgnored private var illustratedPlayers: [String] = []
  @ObservationIgnored private var portraits: [String] = []

  func illustration(_ seat: String) -> String {
    if let archive { return archive.faces.portraits[seat] ?? "unassigned" }
    let players = match?.players ?? accentName
    guard let index = seats.firstIndex(of: seat), players.indices.contains(index)
    else { return Cast.artwork(model(seat)) }
    if illustratedPlayers != players {
      illustratedPlayers = players
      portraits = Cast.artwork(for: players)
    }
    return portraits[index]
  }

  func name(_ seat: String) -> String {
    if let archive {
      let name = Cast.roomName(archive.replay.seats[seat])
      return name.isEmpty ? FlagMap.names[seat] ?? seat : name
    }
    if game == .mafia, !frame["names"][seat].text.isEmpty { return frame["names"][seat].text }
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
  init(_ route: StageRoute, _ library: Library, frames: [Field] = [], archive: FlagArchive? = nil) {
    self.archive = archive
    demo = frames
    self.route = route
    self.library = library
    game = route.game ?? .tank
    match = archive == nil ? route.replay : nil
    if game == .mafia { reveal = route.perspective != .publicCouncil }
    if game == .junqi {
      if route.practice { flagsStage.watch(as: "A") }
      else if case .army(let seat) = route.perspective { flagsStage.watch(as: seat) }
    }
  }

  var perspective: ReplayPerspective {
    if game == .mafia && !reveal { return .publicCouncil }
    if game == .junqi && !flagsStage.viewer.isEmpty { return .army(flagsStage.viewer) }
    return .all
  }

  func switchMatch(_ entry: HistoryEntry) {
    guard entry.replay.kind == game else { return }
    let view = perspective
    stop()
    library.openHistory(entry, perspective: view)
  }
  private func run(_ action: @escaping @MainActor () async throws -> Void) {
    job?.cancel()
    busy = true
    failure = nil
    job = Task {
      do { try await action() } catch {
        if !Task.isCancelled {
          self.failure = MatchService.failureTitle(error)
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
    flagBuffer.cancel()
    councilAudio.stop()
    audio.stop()
    silence()
    playing = false
    busy = false
  }
  func begin() {
    run { [self] in
      if let archive {
        guard archive.authorized else { throw ArenaError.invalid }
        last = archive.replay.last
        try await display(ready ? position : first)
        return
      }
      if practice {
        if game == .junqi { try await flags(token.isEmpty ? "new" : "resume") }
        if game == .tycoon { try await trade(moves) }
        return
      }
      if route.followLive || (match == nil && !route.demo) {
        live = true
        try await refreshLive()
      } else if match == nil && game == .mystery {
        demo = Field.load(game.id + "-demo").rows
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
      let publicStart = game == .mafia && !reveal && !live && !ready
      let end = publicStart ? fullCouncil.count - 1 : last
      let start = ready ? position : live ? last :
        route.paused ? min(end, route.start) : route.start >= end ? 0 : route.start
      playing = !suspended && !route.paused && (start == 0 || live || game == .mafia || roundGame)
      if publicStart {
        try await display(publicIndex(for: start), projected: start)
      } else {
        try await display(start, projected: ready ? projectedCouncilPosition : nil)
      }
    }
  }
  private func refreshLive() async throws {
    let status = try await MatchService.shared.read(game, "status")
    try Task.checkCancellation()
    try await updateLive(status)
  }

  func updateLive(_ status: Field) async throws {
    let id = match?.id ?? status["id"].int
    guard let m = status["matches"].rows.first(where: { $0["id"].int == id }),
      !m["roomSeats"].exists, match == nil || m["created"].int == match?.created
    else {
      throw ArenaError.missing
    }
    let config = m["config"]
    let seats = config["seats"].strings.isEmpty ? config["models"].keys : config["seats"].strings
    let replay = Replay(
      game: game.id, id: id, created: m["created"].int, turns: m["latest"].int,
      players: seats.map { Hub.shortName(config["models"][$0].text) })
    // A selected live row already has a turn count but no frames or council journal.
    let changed = !ready || match?.turns != replay.turns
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
    // A private recording must never fall through to a demo or public service.
    if let archive {
      guard archive.authorized else { throw ArenaError.invalid }
      if let prepared = try await flagBuffer.take(turn) {
        guard archive.authorized else { throw ArenaError.invalid }
        return prepared
      }
      return try await archive.read(turn)
    }
    if demo.indices.contains(turn) { return demo[turn] }
    guard let match else { throw ArenaError.missing }
    let f: Field
    if game == .junqi, let prepared = try await flagBuffer.take(turn) {
      f = prepared
    } else {
      if let upcoming, upcoming.turn == turn {
        await upcoming.task.value
        try Task.checkCancellation()
      }
      f = try await MatchService.shared.read(
        game, "frame?id=\(match.id)&turn=\(turn)", cacheKey: "\(match.key)-\(turn)")
    }
    guard f["state"]["turn"].exists, f["state"]["turn"].int == turn else {
      throw ArenaError.invalid
    }
    return f
  }
  // Speculative public reads do not advance the journal or saved position.
  private func prepareNextTurn(after turn: Int) {
    if let archive {
      flagBuffer.warm(after: turn, through: last, read: archive.read)
      return
    }
    guard demo.isEmpty, let match, turn + 1 <= match.turns, upcoming?.turn != turn + 1 else {
      return
    }
    if game == .junqi {
      flagBuffer.warm(after: turn, through: match.turns) { next in
        try await MatchService.shared.read(.junqi,
          "frame?id=\(match.id)&turn=\(next)", cacheKey: "\(match.key)-\(next)")
      }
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
    journal = ReplaySubtitles.display(end["state"]["log"].rows, for: match)
    nodes = CouncilNode.timeline(journal, match.turns, reveal: reveal)
    last = nodes.count - 1
    if !live {
      library.rememberEnd(
        match,
        end: reveal ? last : CouncilNode.timeline(journal, match.turns, reveal: true).count - 1)
    }
  }
  private var fullCouncil: [CouncilNode] {
    CouncilNode.timeline(journal, match?.turns ?? 0, reveal: true)
  }
  private func publicIndex(for original: Int) -> Int {
    let full = fullCouncil
    guard full.indices.contains(original) else { return 0 }
    let old = full[original]
    return nodes.lastIndex { n in
      n.turn < old.turn || (n.turn == old.turn && (n.line ?? Int.max) <= (old.line ?? Int.max))
    } ?? 0
  }
  var canonicalPosition: Int {
    guard game == .mafia, !reveal, nodes.indices.contains(position) else { return position }
    if let projectedCouncilPosition { return projectedCouncilPosition }
    return fullCouncil.firstIndex {
      $0.line == node.line && $0.turn == node.turn
    } ?? position
  }
  func flipPerspective() {
    guard game == .mafia, !busy else { return }
    let original = canonicalPosition
    playing = false
    councilSingle = false
    director.clear()
    reveal.toggle()
    nodes = CouncilNode.timeline(journal, match?.turns ?? 0, reveal: reveal)
    last = nodes.count - 1
    let target = reveal ? original : publicIndex(for: original)
    run { [self] in
      try await display(target, projected: reveal ? nil : original, save: false)
    }
  }
  private func display(_ index: Int, projected: Int? = nil, save: Bool = true) async throws {
    let i = min(last, max(first, index))
    let t = nodes.indices.contains(i) ? nodes[i].turn - (nodes[i].line == nil ? 0 : 1) : i
    let newFrame = try await fetch(t)
    try Task.checkCancellation()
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
      if i == first {
        previous = Field()
      } else if ready && position == i - 1 {
        previous = state
      } else {
        previous = try await fetch(i - 1)["state"]
      }
      try Task.checkCancellation()
      if first == 0 && i > 0 && !flagsStage.opening["turn"].exists && !live {
        if i == 1 {
          flagsStage.setOpening(previous)
        } else if let opening = try? await fetch(0) {
          flagsStage.setOpening(opening["state"])
        }
        try Task.checkCancellation()
      }
      if let archive {
        guard archive.authorized else { throw ArenaError.invalid }
        previousChat = frame["chat"]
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
      round.load(
        game, previous: previous, frame: newFrame, animate: playing && (!live || ready))
      prepareNextTurn(after: i)
    }
    frame = newFrame
    position = i
    projectedCouncilPosition = projected
    if save, archive == nil, let match { library.save(match, turn: canonicalPosition) }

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
      if index != position + 1 { flagBuffer.cancel() }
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
  func mark(_ piece: String, ranks: [String]) {
    guard game == .junqi, practice, !busy, !setup else { return }
    run { [self] in try await flags("mark", ["piece": piece, "ranks": ranks]) }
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
    } else if action == "mark" {
      frame = end
      flagsStage.receive(end, seat: "A", animate: false)
      if !flagsStage.round.isEmpty { flagsStage.round[flagsStage.round.count - 1] = end }
      effect("pick")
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
    await GameFrameClock.run(while: { !flagsStage.complete }, reduced: { reducedMotion },
      idle: { suspended }
    ) { delta in
      if !suspended { advanceFlags(delta) }
    }
    try Task.checkCancellation()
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
  func choose(_ choice: String) { run { [self] in try await trade(moves + choice) } }
  private func trade(_ history: String) async throws {
    let result = try await MatchService.shared.read(game, "practice?seed=\(seed)&moves=\(history)")
    try Task.checkCancellation()
    guard result["frames"].rows.last?["state"]["board"].exists == true else {
      throw ArenaError.invalid
    }
    choices = Field()
    let moving = history.count > moves.count
    moves = history
    try await animate(result["frames"].rows, moving: moving)
    choices = result["choices"]
  }
  private func animate(_ frames: [Field], moving: Bool) async throws {
    for next in moving ? frames[...] : frames.suffix(1) {
      try Task.checkCancellation()
      let previous = state
      frame = next
      position = state["turn"].int
      let adjacent = previous["turn"].exists && position == previous["turn"].int + 1
      round.load(game, previous: previous, frame: next, animate: moving && adjacent)
      try await finishPracticeRound()
    }
  }

  // Keep the same event order as replay while returning control promptly in practice.
  func finishPracticeRound() async throws {
    var last = ProcessInfo.processInfo.systemUptime
    while !round.complete {
      try await Task.sleep(for: .milliseconds(16))
      let now = ProcessInfo.processInfo.systemUptime
      defer { last = now }
      if suspended { continue }
      let rate = reducedMotion ? 6.0 : game == .tycoon ? 2.8 : 2.5
      for cue in round.advance(min(0.08, now - last) * speed * rate) where library.sound {
        audio.play(cue)
      }
    }
  }
}
