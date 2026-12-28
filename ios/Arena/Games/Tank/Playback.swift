import SpriteKit
import SwiftUI

@MainActor @Observable final class Playback {
  let scene = Battlefield()
  let library: Library
  private(set) var match: Match
  private(set) var frame: Frame?
  private(set) var hit: Event?
  private(set) var casualties = Set<String>()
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
  var atEnd: Bool { match.done && turn == match.latest && finishedTurn && frame != nil }
  var finalSeat: String? { atEnd ? frame?.state.winner ?? match.winner : nil }
  let start: Route
  @ObservationIgnored private var generation = 0
  @ObservationIgnored private var loadTask: Task<Void, Never>?
  @ObservationIgnored private var preload: Task<Void, Never>?
  @ObservationIgnored private var failedTurn: Int?
  @ObservationIgnored private var suspended = false
  @ObservationIgnored private var wasFollowing = false

  init(route: Route, library: Library) {
    self.start = route
    self.library = library
    match = route.match
    live = route.live || library.liveID == route.match.id
    following = route.live
  }

  func begin() {
    scene.models = match.config.models
    scene.onHit = { [weak self] event in
      self?.hit = event
      if let seat = event.seat { self?.casualties.insert(seat) }
    }
    load(start.turn, play: !start.paused && (start.turn < match.latest || following), moving: false)
  }

  private func load(_ n: Int, play: Bool, moving: Bool, once: Bool = false, spotlight: Bool = false)
  {
    single = once
    generation += 1
    let current = generation
    let m = match
    loadTask?.cancel()
    scene.stop()
    playing = play
    loading = true
    readError = nil
    failedTurn = nil
    loadTask = Task { [weak self] in
      do {
        let value = try await ArenaAPI.shared.frame(m, n)
        guard let self, !Task.isCancelled, current == self.generation else { return }
        self.loading = false
        self.frame = value
        self.hit = nil
        self.casualties = moving ? [] : Set(value.kills.compactMap { $0.seat })
        if !value.kills.isEmpty { self.killTurns.insert(n) }
        self.library.save(m, turn: n)
        self.finishedTurn = !moving
        self.scene.show(
          value, animate: moving, rate: self.rate, sound: self.library.sound, reduce: self.reduced,
          step: once, spotlight: spotlight)
        self.prefetch(from: n + 1)
        if self.playing {
          if moving { self.awaitAnimation() } else { self.advance(after: 0.28) }
        }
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

  private func awaitAnimation() {
    scene.finished = { [weak self] in
      guard let self else { return }
      self.finishedTurn = true
      if self.atEnd { self.scene.playSound("win") }
      if self.single {
        self.playing = false
        self.single = false
        return
      }
      self.advance(after: self.frame?.kills.isEmpty == false ? 0.68 : 0)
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
    preload = Task { [weak self] in
      for i in from...min(m.latest, from + 3) {
        if Task.isCancelled { return }
        if let f = try? await ArenaAPI.shared.frame(m, i), !f.kills.isEmpty {
          self?.killTurns.insert(i)
        }
      }
    }
  }

  func watch() async {
    guard !match.done else { return }
    while !Task.isCancelled && !match.done {
      do {
        let status = try await ArenaAPI.shared.status()
        guard !Task.isCancelled else { return }
        guard let m = status.matches.first(where: { $0.key == match.key }) else {
          pause()
          readError = tr("本局已不可用", "Match no longer available")
          return
        }
        library.apply(status)
        let waiting = playing && following && finishedTurn && !loading && turn == match.latest
        live = status.live == m.id
        match = m
        if waiting { advance(after: 0) }
        if !live && !m.done {
          following = false
          if turn == m.latest && finishedTurn { playing = false }
        }
        if m.done { following = false }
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
      if let f = try? await ArenaAPI.shared.frame(m, i), !f.kills.isEmpty { killTurns.insert(i) }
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
    playing = false
    following = false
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
      scene.resume(rate: rate, sound: library.sound)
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
