import UIKit

struct GameRefresh {
  static func rate(maximum: Int, moving: Bool, reduceMotion: Bool, lowPower: Bool,
    thermal: ProcessInfo.ThermalState) -> Int {
    let limit = min(120, max(1, maximum))
    if !moving || reduceMotion || thermal == .critical { return min(limit, 30) }
    if lowPower || thermal == .serious { return min(limit, 60) }
    return limit
  }
}

// A playback task owns its link. When a seek or a dismissal cancels that task,
// discard pending ticks instead of advancing the next scene with stale time.
@MainActor final class GameFrameClock {
  private let frames = AsyncStream<CFTimeInterval>.makeStream(bufferingPolicy: .bufferingNewest(1))

  @objc private func tick(_ link: CADisplayLink) {
    frames.continuation.yield(link.targetTimestamp)
  }

  static func run(
    while active: () -> Bool, reduced: () -> Bool, idle: () -> Bool = { false },
    step: (Double) -> Void
  ) async {
    guard active(), !Task.isCancelled else { return }
    let clock = GameFrameClock()
    let link = CADisplayLink(target: clock, selector: #selector(tick))
    defer {
      link.invalidate()
      clock.frames.continuation.finish()
    }
    let maximum = UIScreen.main.maximumFramesPerSecond
    let process = ProcessInfo.processInfo
    var lastCheck = -Double.infinity
    var lastActive = CACurrentMediaTime()
    var wasLimited = false
    func refresh(_ now: Double) {
      // A prefetched turn can be busy for a single tick. Don't renegotiate
      // the refresh rate at every boundary between consecutive turns.
      if !idle() { lastActive = now }
      let moving = now - lastActive < 0.2
      let reduceMotion = reduced()
      let limited = !moving || reduceMotion
      guard limited != wasLimited || now - lastCheck >= 1 else { return }
      lastCheck = now
      wasLimited = limited
      let fps = Float(GameRefresh.rate(maximum: maximum, moving: moving, reduceMotion: reduceMotion,
        lowPower: process.isLowPowerModeEnabled, thermal: process.thermalState))
      let range = CAFrameRateRange(minimum: min(60, fps), maximum: fps, preferred: fps)
      if link.preferredFrameRateRange != range { link.preferredFrameRateRange = range }
    }

    var previous = CACurrentMediaTime()
    refresh(previous)
    link.add(to: .main, forMode: .common)
    for await now in clock.frames.stream {
      guard active(), !Task.isCancelled else { break }
      guard now > previous else { continue }
      step(now - previous)
      previous = now
      if !active() { break }
      refresh(now)
    }
  }
}
