import AVFoundation
import Observation

/// One mixer per open table. Tracks follow public phase information. Only the
/// director can introduce a private action, after the perspective filter.
@MainActor @Observable final class CouncilAudio {
  @ObservationIgnored private var loops = [String: AVAudioPlayer]()
  @ObservationIgnored private var accents = [AVAudioPlayer]()
  @ObservationIgnored private(set) var voice: AVAudioPlayer?
  private let announcements: Bool
  init(announcements: Bool = Locale.preferredLanguages.first?.hasPrefix("zh") == true) {
    self.announcements = announcements
  }
  @ObservationIgnored private var sessionSettings:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  @ObservationIgnored private var shot: Int?
  @ObservationIgnored private var active = false
  private(set) var unavailable = false

  var tracks: Set<String> { Set(loops.filter { $0.value.isPlaying }.keys) }
  var speaking: Bool { voice?.isPlaying == true }
  var playingEffects: Bool { accents.contains { $0.isPlaying } }

  private func activate() -> Bool {
    if active { return true }
    let session = AVAudioSession.sharedInstance()
    if sessionSettings == nil {
      sessionSettings = (session.category, session.mode, session.categoryOptions)
    }
    do {
      try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)
      active = true
      unavailable = false
      return true
    } catch {
      unavailable = true
      return false
    }
  }

  private func play(_ name: String, volume: Float, loop: Bool = false, rate: Float = 1)
    -> AVAudioPlayer?
  {
    guard
      let url = Bundle.main.url(forResource: name, withExtension: "wav")
        ?? Bundle.main.url(forResource: name, withExtension: "mp3"),
      let player = try? AVAudioPlayer(contentsOf: url)
    else {
      unavailable = true
      return nil
    }
    player.volume = loop ? 0 : volume
    player.numberOfLoops = loop ? -1 : 0
    if rate != 1 {
      player.enableRate = true
      player.rate = rate
    }
    guard player.play() else {
      unavailable = true
      return nil
    }
    if loop { player.setVolume(volume, fadeDuration: 0.35) }
    return player
  }

  func update(_ director: CouncilDirector, speed: Double) {
    guard !active || shot != director.shotID else { return }
    guard !unavailable, activate() else { return }
    let beat = director.beat
    let changed = shot != director.shotID
    shot = director.shotID
    let ballot = beat.kind.ballot || beat.kind == .tally || beat.kind == .badge
    let score = beat.night ? "moon" : ballot ? "verdict" : "debate"
    let bed = beat.night ? "wind" : "hearth"
    let desired: [String: Float] =
      beat.kind == .finish
      ? [:]
      : [
        score: beat.transition ? 0.23 : 0.39, bed: 0.32,
      ]
    for (name, player) in loops where desired[name] == nil {
      player.stop()
      loops.removeValue(forKey: name)
    }
    for (name, gain) in desired {
      if let player = loops[name] {
        if !player.isPlaying { player.play() }
        player.setVolume(gain, fadeDuration: 0.2)
      } else {
        loops[name] = play("council-" + name, volume: gain, loop: true)
      }
    }
    if !changed {
      if let voice, voice.currentTime > 0 { voice.play() }
      return
    }
    voice?.stop()
    voice = nil
    if beat.transition && announcements && director.elapsed < 0.35 {
      voice = play(
        beat.kind == .dawn ? "council-day" : "council-night",
        volume: 0.91, rate: speed > 1 ? 1.26 : 1)
    }
    switch beat.kind {
    case .opening, .dusk: accent("council-howl", volume: 0.41)
    case .dawn: if beat.transition { accent("swipe", volume: 0.44) }
    case .vote, .election: accent("council-deal", volume: 0.4)
    case .wolf, .poison: accent("pulse", volume: 0.57)
    case .seer, .heal, .hunter, .badge: accent("swipe", volume: 0.4)
    default: break
    }
  }

  func impact(_ name: String, on beat: CouncilBeat) {
    guard active else { return }
    switch beat.kind {
    case .finish:
      accent(
        beat.outcome.contains("狼人")
          ? "council-wolf"
          : beat.outcome.contains("好人") ? "council-good" : "bell")
    case .dawn: accent(beat.targets.isEmpty ? "bell" : "knell")
    case .wolf: accent(beat.targets.isEmpty ? "paper" : "swipe")
    default: accent(name)
    }
  }

  private func accent(_ name: String, volume: Float = 0.72) {
    accents.removeAll { !$0.isPlaying }
    if let player = play(name, volume: volume) { accents.append(player) }
  }

  func pause() {
    for player in loops.values { player.pause() }
    for player in accents { player.stop() }
    accents.removeAll()
    if speaking { voice?.pause() } else { voice = nil }
    active = false
  }

  func stop() {
    pause()
    loops.removeAll()
    voice = nil
    shot = nil
    unavailable = false
    if let settings = sessionSettings {
      let session = AVAudioSession.sharedInstance()
      try? session.setActive(false, options: [.notifyOthersOnDeactivation])
      try? session.setCategory(settings.0, mode: settings.1, options: settings.2)
      sessionSettings = nil
    }
  }
}
