import AVFoundation

// Mono loops keep their own playhead while the rate changes. A small pool
// reserves independent voices for contacts, so a hit never resets the motor.
@MainActor
final class MotoMixer {
  private final class Voice {
    let player = AVAudioPlayerNode()
    let speed = AVAudioUnitVarispeed()
    let level = AVAudioMixerNode()
    var clip: String?

    init(_ engine: AVAudioEngine, format: AVAudioFormat) {
      engine.attach(player)
      engine.attach(speed)
      engine.attach(level)
      engine.connect(player, to: speed, format: format)
      engine.connect(speed, to: level, format: format)
      engine.connect(level, to: engine.mainMixerNode, format: nil)
    }

    func play(
      _ name: String, _ buffer: AVAudioPCMBuffer, repeating: Bool,
      volume: Double, pitch: Double, pan: Double
    ) {
      let replace = !repeating || clip != name || !player.isPlaying
      if replace {
        player.stop()
        player.scheduleBuffer(
          buffer, at: nil, options: repeating ? .loops : [], completionHandler: nil)
        clip = name
      }
      speed.rate = Float(max(0.25, min(3, pitch)))
      level.pan = Float(max(-1, min(1, pan)))
      level.outputVolume = Float(min(1, max(0, volume)))
      if replace { player.play() }
    }

    func clear() {
      guard clip != nil else { return }
      player.stop()
      clip = nil
    }
  }

  enum Layer: CaseIterable {
    case bike, intake, tires, skid, wind, weather, surface, rival, traffic, crowd
  }
  let engine = AVAudioEngine()
  private(set) var clips: [String: AVAudioPCMBuffer] = [:]
  private var loops: [Layer: Voice] = [:]
  private var shots: [Voice] = []
  private var cursor = 0
  private var lastShot: [String: Double] = [:]

  init() {
    guard let format = AVAudioFormat(standardFormatWithSampleRate: 32000, channels: 1),
      let index = Bundle.main.url(forResource: "moto-sounds", withExtension: "json"),
      let bank = Bundle.main.url(forResource: "moto-sounds", withExtension: "bin"),
      let data = try? Data(contentsOf: bank, options: .mappedIfSafe),
      let ranges = try? JSONDecoder().decode([String: [Int]].self, from: Data(contentsOf: index))
    else { return }
    data.withUnsafeBytes { bytes in
      let samples = bytes.bindMemory(to: Int16.self)
      for (id, range) in ranges {
        guard range.count == 2, range[0] >= 0, range[1] > 0, range[0] + range[1] <= samples.count,
          let clip = AVAudioPCMBuffer(
            pcmFormat: format, frameCapacity: AVAudioFrameCount(range[1])),
          let channel = clip.floatChannelData?[0]
        else { continue }
        clip.frameLength = clip.frameCapacity
        for i in 0..<range[1] { channel[i] = Float(samples[range[0] + i]) / 32768 }
        clips[id] = clip
      }
    }
    for layer in Layer.allCases { loops[layer] = Voice(engine, format: format) }
    shots = (0..<8).map { _ in Voice(engine, format: format) }
    engine.mainMixerNode.outputVolume = 0.76
  }

  func loop(_ layer: Layer, _ name: String, _ gain: Double, _ pitch: Double = 1, _ pan: Double = 0)
  {
    guard engine.isRunning, gain > 0.002, let clip = clips[name] else {
      loops[layer]?.clear()
      return
    }
    loops[layer]?.play(name, clip, repeating: true, volume: gain, pitch: pitch, pan: pan)
  }

  func shot(_ name: String, _ gain: Double, _ pan: Double = 0, _ pitch: Double = 1) {
    guard engine.isRunning, let buffer = clips[name], !shots.isEmpty else { return }
    let now = ProcessInfo.processInfo.systemUptime
    guard now - (lastShot[name] ?? -1) > (name == "bump" ? 0.22 : 0.06) else { return }
    lastShot[name] = now
    shots[cursor].play(name, buffer, repeating: false, volume: gain, pitch: pitch, pan: pan)
    cursor = (cursor + 1) % shots.count
  }

  func clear() {
    for voice in loops.values { voice.clear() }
    for voice in shots { voice.clear() }
    lastShot.removeAll()
  }
}

@MainActor
final class MotoScore {
  private(set) var backing: AVAudioPlayer?
  private var lead: AVAudioPlayer?
  private(set) var title: String?

  static func track(_ world: MotoWorld) -> String {
    switch world {
    case .city, .pass, .snow: "midnight"
    case .forest, .coast: "breakwater"
    case .dunes: "redline"
    }
  }

  private func player(_ name: String, loop: Bool) -> AVAudioPlayer? {
    guard let url = Bundle.main.url(forResource: "moto-" + name, withExtension: "mp3"),
      let player = try? AVAudioPlayer(contentsOf: url)
    else { return nil }
    player.numberOfLoops = loop ? -1 : 0
    player.volume = 0
    player.prepareToPlay()
    return player
  }

  func play(_ name: String, at time: Double, intensity: Double, duck: Bool) {
    if title != name {
      stop()
      title = name
      backing = player(name, loop: name != "podium")
      if name != "podium" { lead = player("overdrive", loop: true) }
      let downbeat = (backing?.deviceCurrentTime ?? 0) + 0.04
      for song in [backing, lead].compactMap({ $0 }) {
        song.currentTime = max(0, time).truncatingRemainder(dividingBy: song.duration)
        song.play(atTime: downbeat)
      }
    }
    let scale: Float = duck ? 0.58 : 1
    backing?.setVolume((name == "podium" ? 0.32 : 0.24) * scale, fadeDuration: 0.14)
    lead?.setVolume(Float(intensity) * 0.15 * scale, fadeDuration: 0.14)
  }

  func stop() {
    backing?.stop()
    lead?.stop()
    backing = nil
    lead = nil
    title = nil
  }
}
