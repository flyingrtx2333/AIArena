import Combine
import SpriteKit
import SwiftUI

@MainActor @Observable final class Playback {
  let scene = Battlefield()
  private let api: ArenaAPI
  let library: Library
  let seatTitles: [String: String]
  private(set) var pilots: TankPilots
  private(set) var thinking = Set<String>()
  func isThinking(_ seat: String) -> Bool {
    following && finishedTurn && turn == match.latest && thinking.contains(seat)
      && frame?.state.tanks[seat]?.alive == true
  }
  private(set) var match: Match
  private(set) var frame: Frame?
  private(set) var hit: Event?
  @Observable final class SeatStatus {
    var eliminated = false
    var radio: String?
  }
  let seats: [String: SeatStatus]
  private(set) var hasFrame = false
  private(set) var single = false
  private(set) var playing = false
  private(set) var following = false
  private(set) var loading = false
  private(set) var live: Bool
  private(set) var readError: String?
  private(set) var finishedTurn = true
  private(set) var killTurns = Set<Int>()
  var rate = 1.0
  var reduced = false
  var turn: Int { frame?.turn ?? start.turn }
  // Send the latest position directly to the counter and scrubber, including
  // views recreated after rotation. Only changes at the ends affect buttons.
  let position: CurrentValueSubject<Int, Never>
  private(set) var hasPrevious: Bool
  private(set) var hasNext: Bool
  private let archive: Replay?
  @ObservationIgnored private var checkpoint: Task<Void, Never>?
  @ObservationIgnored private var checkpointOwner = ""
  var atEnd: Bool { finishedTurn && match.done && turn == match.latest && hasFrame }
  var cadence: TankCadence {
    guard playing else { return .idle }
    if !finishedTurn || turn < match.latest { return .battle }
    return following && live ? .liveWait : .idle
  }
  var finalSeat: String? { atEnd ? frame?.state.winner ?? match.winner : nil }
  var winners: [String] { finalSeat?.split(separator: ",").map(String.init) ?? [] }
  private(set) var layout: TankLayout
  let start: Route
  @ObservationIgnored private var generation = 0
  @ObservationIgnored private var loadTask: Task<Void, Never>?
  @ObservationIgnored private var nextFrame: Frame?
  @ObservationIgnored private var preload: Task<Void, Never>?
  @ObservationIgnored private var failedTurn: Int?
  @ObservationIgnored private var suspended = false
  @ObservationIgnored private var wasFollowing = false

  init(route: Route, library: Library, api: ArenaAPI = .shared) {
    self.api = api
    self.start = route
    self.library = library
    seats = route.match.seats.reduce(into: [:]) { $0[$1] = SeatStatus() }
    position = CurrentValueSubject(route.turn)
    hasPrevious = route.turn > 0
    hasNext = route.turn < route.match.latest
    archive = route.match.done && route.match.seats.count == 8 ? Replay(route.match) : nil
    let models = route.match.seats.map(route.match.model)
    seatTitles = route.match.seats.reduce(into: [:]) { titles, seat in
      titles[seat] = DuelCast.title(route.match.model(seat), seat: seat, players: models)
    }
    let initial = TankLayout(seats: route.match.seats, teamMode: route.match.config.team_mode == true)
    layout = initial
    pilots = TankPilots(route.match, layout: initial)
    match = route.match
    live = route.live || library.liveID == route.match.id
    following = route.live
  }

  func begin() {
    scene.models = match.config.models
    scene.onHit = { [weak self] event in
      guard let self else { return }
      // Only the director shows an impact banner. Publishing an invisible
      // banner also invalidated the entire stage on the following turn.
      if self.scene.directed { self.hit = event }
      if let seat = event.seat {
        self.pilots.hit(seat)
        self.seats[seat]?.eliminated = true
      }
    }
    load(start.turn, play: !start.paused && (start.turn < match.latest || following), moving: false)
  }

  private func load(_ n: Int, play: Bool, moving: Bool, once: Bool = false, spotlight: Bool = false)
  {
    flushProgress()
    single = once
    generation += 1
    let current = generation
    let m = match
    nextFrame = nil
    loadTask?.cancel()
    preload?.cancel()
    // At startup the opening frame only holds for 280 ms. Start the next
    // pair alongside it so a slow first connection doesn't stall turn + 2.
    if play, !moving, m.done, m.id > 0, m.seats.count == 8, n + 2 <= m.latest {
      preload = Task { [api] in
        _ = try? await api.frame(m, n + 2, buffer: true)
      }
    }
    let continuing = moving && playing && !single
    scene.stop(keepAudio: continuing)
    playing = play
    loading = true
    readError = nil
    failedTurn = nil
    loadTask = Task { [weak self, api] in
      do {
        let value: Frame
        do {
          value = try await api.frame(m, n, buffer: play)
        } catch let error as URLError where [.timedOut, .networkConnectionLost].contains(error.code) {
          try await Task.sleep(for: .milliseconds(300))
          value = try await api.frame(m, n, buffer: play)
        }
        guard let self, !Task.isCancelled, current == self.generation else { return }
        self.loading = false
        self.present(value, moving: moving, once: once, spotlight: spotlight, continuing: continuing)
      } catch {
        guard let self, !Task.isCancelled, current == self.generation else { return }
        self.loading = false
        self.playing = false
        self.failedTurn = n
        self.readError =
          error is ArenaError ? tr("此回合暂不可用", "Round unavailable") : tr("网络连接中断", "Connection lost")
      }
    }
  }

  private func present(_ value: Frame, moving: Bool, once: Bool = false,
    spotlight: Bool = false, continuing: Bool = false)
  {
    let m = match
    if frame == nil {
      hasFrame = true
      // Archived listings can omit team_mode. Resolve both wings before drawing the first pose.
      let resolved = TankLayout(seats: m.seats, teamMode: m.config.team_mode == true, teams: value.state.teams)
      if resolved.teams != layout.teams {
        layout = resolved
        pilots = TankPilots(m, layout: resolved)
      }
      scene.configure(resolved)
    }
    frame = value
    if hit != nil { hit = nil }
    let kills = value.kills
    for (seat, status) in seats {
      let tank = value.state.tanks[seat]
      let out = tank?.alive == false && !(moving && kills.contains { $0.seat == seat })
      if status.eliminated != out { status.eliminated = out }
      if status.radio != tank?.radio { status.radio = tank?.radio }
    }
    if !kills.isEmpty && !killTurns.contains(value.turn) { killTurns.insert(value.turn) }
    updateProgress(continuous: moving && !once && playing)
    if finishedTurn == moving { finishedTurn = !moving }
    pilots.begin(value, duration: moving ? (once ? 0.94 : 0.68) / rate : 0,
      live: following)
    scene.show(
      value, animate: moving, rate: rate, sound: library.sound, reduce: reduced,
      step: once, spotlight: spotlight, continuing: continuing)
    prefetch(from: value.turn + 1)
    if playing {
      if moving { awaitAnimation() } else { advance(after: 0.28) }
    }
  }

  private func updateProgress(continuous: Bool) {
    if position.value != turn { position.send(turn) }
    if hasPrevious != (turn > 0) { hasPrevious = turn > 0 }
    if hasNext != (turn < match.latest) { hasNext = turn < match.latest }
    guard continuous, archive != nil else {
      library.save(archive ?? Replay(match), turn: turn)
      return
    }
    // Throttle instead of debouncing: fast playback must still get periodic
    // checkpoints. An explicit transport action flushes the latest frame.
    guard checkpoint == nil else { return }
    checkpointOwner = library.account.ref
    checkpoint = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(900)) } catch { return }
      guard !Task.isCancelled else { return }
      self?.flushProgress()
    }
  }

  private func flushProgress() {
    guard let checkpoint, let archive else { return }
    checkpoint.cancel()
    self.checkpoint = nil
    // Don't restore cleared history, or write into a different account.
    guard library.account.ref == checkpointOwner, library.history.first == archive.key else { return }
    library.save(archive, turn: turn)
  }

  private func awaitAnimation() {
    scene.finished = { [weak self] in
      guard let self else { return }
      // Swap a decoded replay frame on this display tick. Going through the
      // loading state here redraws the eight seats twice and repeats tick zero.
      if self.playing, !self.single, let next = self.nextFrame, next.turn == self.turn + 1 {
        self.nextFrame = nil
        self.present(next, moving: true, continuing: true)
        return
      }
      self.finishedTurn = true
      self.flushProgress()
      if self.atEnd { self.scene.playSound("win") }
      if self.single {
        self.playing = false
        self.single = false
        return
      }
      // In a squad battle other tanks keep moving through a knockout.
      let hold = self.match.seats.count != 8 && self.frame?.kills.isEmpty == false
      self.advance(after: hold ? 0.68 : 0)
    }
  }

  private func advance(after delay: Double) {
    guard playing else { return }
    if turn >= match.latest {
      if match.done || !following { playing = false }
      return
    }
    let current = generation
    loadTask = Task { [weak self] in
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
      guard let self, self.playing, !Task.isCancelled, self.generation == current else { return }
      self.load(self.turn + 1, play: true, moving: true)
    }
  }

  private func prefetch(from: Int) {
    let m = match
    preload?.cancel()
    guard from <= m.latest else { return }
    preload = Task { [weak self, api] in
      if m.done && m.id > 0 && m.seats.count == 8 {
        async let batch = api.bufferSquad(m, from: from)
        if let next = try? await api.frame(m, from, buffer: true), !Task.isCancelled {
          self?.pilots.prepare(next)
          self?.nextFrame = next
        }
        let kills = await batch
        guard !Task.isCancelled, !kills.isEmpty else { return }
        if let self, !self.killTurns.isSuperset(of: kills) { self.killTurns.formUnion(kills) }
        return
      }
      for i in from...min(m.latest, from + 3) {
        if Task.isCancelled { return }
        if let f = try? await api.frame(m, i, buffer: true), !f.kills.isEmpty {
          self?.killTurns.insert(i)
        }
      }
    }
  }

  // A status update may arrive during a shot. Let the animation finish before
  // consuming the next turn, and never restart the current one on an idle poll.
  @discardableResult
  func receive(_ status: Snapshot) -> Bool {
    guard let m = status.matches.first(where: { $0.key == match.key }) else {
      pause()
      readError = tr("本局已不可用", "Match no longer available")
      return false
    }
    library.apply(status)
    let waiting = playing && following && finishedTurn && !loading && turn == match.latest
    live = status.live == m.id
    thinking = live ? Set((status.streams ?? [:]).compactMap { $0.value.done == true ? nil : $0.key }) : []
    match = m
    hasNext = turn < m.latest
    if waiting && (turn < m.latest || m.done) { advance(after: 0) }
    if !live && !m.done {
      following = false
      if turn == m.latest && finishedTurn { playing = false }
    }
    if m.done { following = false }
    return true
  }

  func watch() async {
    guard !match.done else { return }
    while !Task.isCancelled && !match.done {
      do {
        let status = try await api.status()
        guard !Task.isCancelled else { return }
        guard receive(status) else { return }
      } catch {
        if !Task.isCancelled { library.offline = true }
      }
      try? await Task.sleep(for: .seconds(live ? 1.2 : 4))
    }
  }

  func indexHighlights() async {
    let m = match
    guard m.done else { return }
    // Never download a whole replay for a marker. For online games use the last round.
    for i in (ArenaAPI.isLocal(m) ? 0 : m.latest)...m.latest {
      if Task.isCancelled { return }
      if let f = try? await api.frame(m, i), !f.kills.isEmpty { killTurns.insert(i) }
    }
  }

  func step() {
    guard !loading, turn < match.latest else { return }
    following = false
    load(turn + 1, play: true, moving: true, once: true)
  }
  func replayHit(_ n: Int) {
    guard killTurns.contains(n) else { return }
    following = false
    load(n, play: true, moving: true, once: true, spotlight: true)
  }
  func seek(_ n: Int, play: Bool = false) {
    following = false
    let t = min(match.latest, max(0, n))
    load(t, play: play && t < match.latest, moving: false)
  }
  func retry() { load(failedTurn ?? turn, play: false, moving: false) }
  func follow() {
    following = true
    load(match.latest, play: true, moving: false)
  }
  func pause() {
    flushProgress()
    playing = false
    following = false
    pilots.freeze(!finishedTurn)
    scene.stop()
    generation += 1
    loadTask?.cancel()
    loading = false
  }
  // Pressing play during a single animated step continues from that position.
  func playButton() {
    if single && playing {
      single = false
    } else {
      toggle()
    }
  }
  func toggle() {
    if playing {
      pause()
      return
    }
    if frame == nil {
      retry()
      return
    }
    if !finishedTurn {
      playing = true
      pilots.freeze(false)
      scene.resume(rate: rate, sound: library.sound)
      // Backgrounding cancels prefetch, even if the scene is mid-turn.
      if archive != nil && nextFrame == nil { prefetch(from: turn + 1) }
      awaitAnimation()
    } else if turn == match.latest {
      if live { follow() } else { seek(0, play: true) }
    } else {
      load(turn + 1, play: true, moving: true)
    }
  }
  func setRate(_ speed: Double) {
    rate = speed
    scene.changeRate(rate)
  }
  func background() {
    suspended = playing
    wasFollowing = following
    pause()
    preload?.cancel()
  }
  func foreground() {
    if frame == nil {
      begin()
    } else if suspended {
      if wasFollowing && live { follow() } else if !atEnd { toggle() }
    }
    suspended = false
  }
  func close() {
    pause()
    preload?.cancel()
  }
}
