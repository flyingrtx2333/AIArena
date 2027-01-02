import AVFoundation
import UIKit

@MainActor
final class MotoAudio {
  private var engine: AVAudioEngine?
  private var sourceNode: AVAudioSourceNode?
  private var running = false
  private let lock = NSLock()
  private var targetFreq: Double = 62
  private var targetGain: Double = 0
  private var targetBoost: Double = 0
  private var phase1: Double = 0
  private var phase2: Double = 0

  private let lightImpact = UIImpactFeedbackGenerator(style: .light)
  private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
  private let heavyImpact = UIImpactFeedbackGenerator(style: .heavy)

  var enabled: Bool = true {
    didSet {
      if !enabled { stop() }
    }
  }

  func prepareHaptics() {
    lightImpact.prepare()
    mediumImpact.prepare()
    heavyImpact.prepare()
  }

  func start() {
    guard enabled, !running else { return }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.ambient, options: [.mixWithOthers])
    try? session.setActive(true)

    let audioEngine = AVAudioEngine()
    let format = audioEngine.outputNode.inputFormat(forBus: 0)
    let sampleRate = format.sampleRate > 0 ? format.sampleRate : 44100.0

    let node = AVAudioSourceNode { [weak self] _, _, frameCount, audioBufferList -> OSStatus in
      guard let self else { return noErr }
      let abl = UnsafeMutableAudioBufferListPointer(audioBufferList)
      self.lock.lock()
      let freq = self.targetFreq
      let gain = self.targetGain
      let boost = self.targetBoost
      var p1 = self.phase1
      var p2 = self.phase2
      self.lock.unlock()

      let inc1 = 2.0 * Double.pi * freq / sampleRate
      let inc2 = 2.0 * Double.pi * (freq * 2.02) / sampleRate
      for frame in 0..<Int(frameCount) {
        let base = sin(p1) * 0.55 + sin(p2) * (0.28 + 0.18 * boost)
        let growl = sin(p1 * 0.5) * 0.22
        let sample = Float((base + growl) * gain)
        p1 += inc1
        p2 += inc2
        if p1 > 2.0 * Double.pi { p1 -= 2.0 * Double.pi }
        if p2 > 2.0 * Double.pi { p2 -= 2.0 * Double.pi }
        for buf in abl {
          buf.mData?.assumingMemoryBound(to: Float.self)[frame] = sample
        }
      }

      self.lock.lock()
      self.phase1 = p1
      self.phase2 = p2
      self.lock.unlock()
      return noErr
    }

    audioEngine.attach(node)
    audioEngine.connect(node, to: audioEngine.mainMixerNode, format: format)
    audioEngine.mainMixerNode.outputVolume = 0.26
    do {
      try audioEngine.start()
      engine = audioEngine
      sourceNode = node
      running = true
    } catch {
      running = false
    }
  }

  func update(speed: Double, boosting: Bool, active: Bool) {
    guard enabled else { return }
    if active && !running { start() }
    lock.lock()
    if active {
      let norm = max(0, min(1, speed / 75.0))
      targetFreq = 58 + norm * 165 + (boosting ? 36 : 0)
      targetGain = 0.08 + norm * 0.14 + (boosting ? 0.06 : 0)
      targetBoost = boosting ? 1.0 : 0.0
    } else {
      targetGain = 0
      targetBoost = 0
    }
    lock.unlock()
  }

  func triggerCollision(intensity: Double) {
    if intensity >= 0.7 {
      heavyImpact.impactOccurred(intensity: min(1.0, CGFloat(intensity)))
    } else if intensity >= 0.35 {
      mediumImpact.impactOccurred(intensity: min(1.0, CGFloat(intensity + 0.2)))
    } else {
      lightImpact.impactOccurred(intensity: 0.6)
    }
  }

  func triggerKick() {
    mediumImpact.impactOccurred(intensity: 0.9)
  }

  func triggerTick() {
    lightImpact.impactOccurred(intensity: 0.7)
  }

  func stop() {
    lock.lock()
    targetGain = 0
    lock.unlock()
    engine?.stop()
    engine = nil
    sourceNode = nil
    running = false
  }
}
