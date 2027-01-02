import AVFoundation
import Observation
import SwiftUI

/// One mixer per open table. Tracks follow public phase information. Only the
/// director can introduce a private action, after the perspective filter.
@MainActor @Observable final class CouncilAudio {
  @ObservationIgnored private var loops = [String: AVAudioPlayer]()
  @ObservationIgnored private var accents = [AVAudioPlayer]()
  @ObservationIgnored private(set) var voice: AVAudioPlayer?
  private let announcements: Bool
  private var transition = false
  private var seats = [String]()
  var music: Float = setting("music", 0.46) { didSet { save("music", music) } }
  var ambience: Float = setting("ambience", 0.37) { didSet { save("ambience", ambience) } }
  var effects: Float = setting("effects", 0.64) { didSet { save("effects", effects) } }
  private static func setting(_ name: String, _ fallback: Float) -> Float {
    (UserDefaults.standard.object(forKey: "council." + name) as? NSNumber)?.floatValue ?? fallback
  }
  private func gain(_ name: String) -> Float {
    (name == "wind" || name == "hearth") ? ambience * 0.86 : music * (transition ? 0.50 : 0.85)
  }
  private func save(_ name: String, _ value: Float) {
    UserDefaults.standard.set(value, forKey: "council." + name)
    for (key, player) in loops { player.setVolume(gain(key), fadeDuration: 0.08) }
    if name == "effects" && value == 0 { for player in accents { player.stop() } }
  }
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

  private func play(
    _ name: String, volume: Float, loop: Bool = false, rate: Float = 1, pan: Float = 0
  )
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
    player.pan = pan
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
    transition = beat.transition
    seats = director.before["seats"].strings
    let desired: [String: Float] =
      beat.kind == .finish
      ? [:]
      : [
        score: gain(score), bed: gain(bed),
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
    let pan = pan(beat.source)
    switch beat.kind {
    case .opening: accent("howl", volume: 0.62, rate: 0.94)
    case .dusk: accent("swipe", volume: 0.34, rate: 0.72)
    case .tally: accent("deal", volume: 0.72, rate: 1)
    case .wolf, .poison: accent("pulse", volume: 0.65, rate: 0.93, pan: pan)
    case .seer, .heal, .hunter, .hold, .badge, .proposal:
      accent("swipe", volume: 0.42, rate: 1.2, pan: pan)
    default: break
    }
  }
  private func pan(_ id: String) -> Float {
    guard let i = seats.firstIndex(of: id) else { return 0 }
    return 0.58 * sin((Float(i) - 0.5) * 2 * Float.pi / Float(seats.count))
  }

  func impact(_ name: String, on beat: CouncilBeat) {
    guard active else { return }
    let clip: (String, Float, Float)
    switch beat.kind {
    case .finish:
      clip = (
        beat.outcome.contains("狼人") ? "wolf" : beat.outcome.contains("好人") ? "good" : "bell", 1, 1
      )
    case .dawn: clip = (beat.targets.isEmpty ? "bell" : "knell", 0.88, 1)
    case .dusk: clip = ("howl", 0.62, 0.94)
    case .proposal: clip = ("paper", 0.28, 0.92)
    case .wolf: clip = (beat.targets.isEmpty ? "paper" : "swipe", 1, 0.72)
    case .vote, .election: clip = ("paper", 0.38, 1.1)
    case .tally: clip = (beat.title == "放逐结果" ? "gavel" : "bell", 0.88, 0.94)
    case .seer: clip = ("bell", 0.64, 1.52)
    case .heal: clip = ("bell", 0.61, 1.95)
    case .poison: clip = ("knell", 0.63, 1.21)
    case .hold: clip = ("paper", 0.36, 0.84)
    case .hunter: clip = ("rifle", 0.94, 1)
    default: clip = (name, 0.72, 1)
    }
    accent(clip.0, volume: clip.1, rate: clip.2, pan: pan(beat.target))
  }
  private func accent(_ name: String, volume: Float, rate: Float, pan: Float = 0) {
    accents.removeAll { !$0.isPlaying }
    if effects > 0,
      let player = play("council-" + name, volume: volume * effects, rate: rate, pan: pan)
    {
      accents.append(player)
    }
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

struct CouncilMixer: View {
  @Bindable var audio: CouncilAudio
  let sound: Bool
  let toggle: () -> Void
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    VStack(spacing: 15) {
      HStack {
        Text(tr("声音", "Sound")).font(.headline)
        Spacer()
        Button(action: toggle) {
          Label(
            sound ? tr("静音", "Mute") : tr("开启声音", "Unmute"),
            systemImage: sound ? "speaker.wave.2" : "speaker.slash")
        }
        StageButton("xmark", tr("完成", "Done")) { dismiss() }.accessibilityIdentifier(
          "council-mix-close")
      }
      Divider()
      row(tr("背景音乐", "Music"), $audio.music)
      row(tr("环境声", "Ambience"), $audio.ambience)
      row(tr("动作音效", "Effects"), $audio.effects)
    }.font(.subheadline).padding(20).tint(Color.ice).presentationBackground(Color.ink)
      .arenaSwipeBack { dismiss() }
  }
  private func row(_ name: String, _ gain: Binding<Float>) -> some View {
    HStack(spacing: 12) {
      Text(name).frame(width: 76, alignment: .leading)
      Slider(value: gain, in: 0...1, step: 0.01).accessibilityLabel(name)
      Text("\(Int((gain.wrappedValue*100).rounded()))%").monospacedDigit().foregroundStyle(
        Color.dim
      ).frame(width: 48)
    }
  }
}
