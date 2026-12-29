import AVFoundation
import Observation

struct RoundCue: Equatable {
  let time: Double
  let clip: String
  let pan: Float
  init(_ time: Double, _ clip: String, _ pan: Float = 0) {
    self.time = time
    self.clip = clip
    self.pan = pan
  }
}

// Normalized time is owned by the replay. Scrubbing, pausing and speeding up
// never start independent timers or re-emit cues from the previous frame.
@MainActor @Observable final class RoundPlayback {
  private(set) var before = Field()
  private(set) var events = [Field]()
  private(set) var progress = 1.0
  private(set) var blocks: BlockTurn?
  private(set) var duration = 1.0
  private(set) var film = false
  private(set) var cues = [RoundCue]()
  var complete: Bool { progress >= 1 }
  var single = false

  func load(_ game: Game, previous: Field, frame: Field, film: Bool, animate: Bool) {
    let state = frame["state"].exists ? frame["state"] : frame
    before = previous
    events = (game == .starorbit ? state : frame)["events"].rows
    if game == .starorbit { events.removeAll { !$0["private"].text.isEmpty } }
    if [.sanguo, .mystery].contains(game), events.isEmpty, let line = state["log"].rows.first {
      events = [line]
    }
    self.film = film
    var sounds = [RoundCue]()
    let result = !state["result"].text.isEmpty || !state["result"]["reason"].text.isEmpty
    let types = Set(events.map { $0["type"].text })
    func pan(_ row: Field) -> Float {
      ["A": -0.38, "B": 0.38, "C": -0.2, "D": 0.2][row["seat"].text] ?? 0
    }
    switch game {
    case .tetris:
      duration = 0.64
      if types.contains("place") {
        sounds += [.init(0.34, "blocks-drop"), .init(0.56, "blocks-lock")]
      }
      let clears = events.filter { $0["type"].text == "clear" }
      if let best = clears.max(by: { $0["lines"].int < $1["lines"].int }) {
        sounds.append(
          .init(
            0.61, "blocks-clear\(max(1,min(4,best["lines"].int)))",
            clears.count == 1 ? pan(best) : 0))
      }
      if let row = clears.first(where: { $0["combo"].int >= 2 }) {
        sounds.append(.init(0.76, "blocks-combo", pan(row)))
      }
      if let row = clears.first(where: { $0["garbage"].int > 0 && $0["target"].exists }) {
        sounds.append(.init(0.69, "blocks-send", pan(row)))
      }
      if let row = events.first(where: { $0["type"].text == "garbage_in" }) {
        sounds.append(.init(0.8, "blocks-hit", pan(row)))
      }
      if types.contains("ko") {
        sounds.append(.init(types.contains("garbage_in") ? 0.82 : 0.56, "blocks-ko"))
      }
    case .bubble:
      duration = types.contains("burst") || types.contains("ko") ? 1.45 : 0.88
      for (clip, t) in [
        "plant": 0.08, "burst": 0.48, "pickup": 0.58, "guard": 0.64, "ko": 0.74, "tide": 0.34,
      ] where types.contains(clip) {
        sounds.append(.init(t, "splash-" + clip))
      }
    case .tycoon:
      let e = events.first ?? Field()
      duration = 2.5 + 0.09 * Double(min(9, max(0, e["steps"].int)))
      if e.exists {
        sounds = [
          .init(0.01, "bay-roll"),
          .init(0.7, e["fee"].int > 0 ? "bay-fee" : e["cost"].int > 0 ? "bay-buy" : "bay-pass"),
        ]
      }
    case .tiandao:
      duration =
        film
        ? 5.166 : types.isDisjoint(with: ["fight", "ascend", "interrupt", "thunder"]) ? 2.8 : 4.2
      if !film {
        sounds = [
          .init(0.12, "swipe"),
          .init(
            0.53,
            types.contains("fight")
              ? "clash"
              : types.contains("thunder") || types.contains("interrupt") ? "blast" : "bell"),
        ]
        if types.contains("realm") || types.contains("ascend") {
          sounds.append(.init(0.72, "blocks-combo"))
        }
      }
    case .starorbit:
      let kinds = Set(events.map { $0["kind"].text })
      duration = kinds.contains("battle") ? 3.9 : 2.55
      if kinds.contains("move") { sounds.append(.init(0.09, "swipe")) }
      if kinds.contains("battle") {
        sounds += [.init(0.46, "fire"), .init(0.55, "fire"), .init(0.66, "destroy")]
      }
      if kinds.contains("claim") { sounds.append(.init(0.79, "bell")) }
      if !kinds.isDisjoint(with: ["war", "ally", "treaty", "anomaly"]) {
        sounds.append(.init(0.27, "pulse"))
      }
    case .sanguo:
      let card = events.first?["card"].text ?? ""
      duration = 2.15
      if !card.isEmpty {
        sounds = [
          .init(0.03, "paper"),
          .init(
            0.48,
            [
              "杀": "clash", "闪": "swipe", "桃": "bell", "承受": "rebuff", "战鼓": "gavel", "不救": "knell",
            ][card] ?? "pulse"),
        ]
      }
    case .mystery:
      duration = types.contains("speech") ? 4.4 : 3.1
      sounds = [.init(0.08, "paper")]
      if events.contains(where: { !$0["exhibit"].text.isEmpty }) {
        sounds.append(.init(0.45, "bell"))
      }
    default: duration = 1
    }
    if state["turn"].int == 0 {
      duration = game == .mystery ? 4 : 0.8
      sounds = []
    } else if result && !film {
      sounds.append(
        .init(
          game == .tetris ? 1 : 0.89,
          game == .tycoon
            ? "bay-end" : game == .tetris ? "blocks-finish" : game == .mystery ? "gavel" : "win"))
    }
    cues = sounds.sorted { $0.time < $1.time }
    progress = animate ? 0 : 1
    if game == .tetris {
      blocks = BlockTurn(state: state, previous: previous, events: events, progress: progress)
    } else if blocks != nil {
      blocks = nil
    }
  }

  func advance(_ seconds: Double) -> [RoundCue] {
    guard seconds > 0, !complete else { return [] }
    let old = progress
    progress = min(1, old + seconds / duration)
    blocks?.advance(to: progress)
    return cues.filter { old < $0.time && $0.time <= progress }
  }
}

@MainActor @Observable final class ReplayAudio {
  @ObservationIgnored private var players = [AVAudioPlayer]()
  @ObservationIgnored private var track: AVAudioPlayer?
  @ObservationIgnored private var settings:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private(set) var unavailable = false
  private(set) var music = ""
  var playing: Bool { players.contains { $0.isPlaying } || track?.isPlaying == true }

  private func player(_ clip: String) -> AVAudioPlayer? {
    guard !unavailable else { return nil }
    do {
      let session = AVAudioSession.sharedInstance()
      if settings == nil {
        settings = (session.category, session.mode, session.categoryOptions)
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try session.setActive(true)
      }
      guard
        let url = Bundle.main.url(forResource: clip, withExtension: "wav")
          ?? Bundle.main.url(forResource: clip, withExtension: "mp3")
      else {
        unavailable = true
        return nil
      }
      return try AVAudioPlayer(contentsOf: url)
    } catch {
      unavailable = true
      return nil
    }
  }
  func play(_ cue: RoundCue, volume: Float = 0.7) {
    players.removeAll { !$0.isPlaying }
    guard let clip = player(cue.clip) else { return }
    clip.volume = volume
    clip.pan = cue.pan
    if clip.play() { players.append(clip) } else { unavailable = true }
  }
  func score(_ name: String) {
    if name != music {
      track?.stop()
      music = name
      track = name.isEmpty ? nil : player(name)
      track?.numberOfLoops = -1
      track?.volume = 0
    }
    if let track, !track.isPlaying {
      if !track.play() { unavailable = true }
      track.setVolume(0.19, fadeDuration: 0.35)
    }
  }
  func pause() {
    players.forEach { $0.stop() }
    players.removeAll()
    track?.pause()
  }
  func stop() {
    pause()
    track = nil
    music = ""
    unavailable = false
    if let settings {
      let session = AVAudioSession.sharedInstance()
      try? session.setActive(false, options: [.notifyOthersOnDeactivation])
      try? session.setCategory(settings.0, mode: settings.1, options: settings.2)
      self.settings = nil
    }
  }
}
