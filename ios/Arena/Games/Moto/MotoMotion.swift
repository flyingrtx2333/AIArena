import CoreMotion
import SwiftUI
import UIKit

@MainActor
final class MotoGyroController {
  private let manager = CMMotionManager()
  private var neutral: Double?
  private(set) var active = false
  private(set) var steer: Double = 0

  var isAvailable: Bool { manager.isDeviceMotionAvailable }

  func start() {
    guard manager.isDeviceMotionAvailable, !active else { return }
    active = true
    neutral = nil
    steer = 0
    manager.deviceMotionUpdateInterval = 1.0 / 60.0
    manager.startDeviceMotionUpdates()
  }

  func recalibrate() {
    neutral = nil
  }

  func stop() {
    if active {
      manager.stopDeviceMotionUpdates()
    }
    active = false
    neutral = nil
    steer = 0
  }

  func sample(orientation: UIInterfaceOrientation) -> Double {
    guard active, let motion = manager.deviceMotion else {
      steer = 0
      return 0
    }
    let g = motion.gravity
    let raw: Double =
      switch orientation {
      case .landscapeLeft: g.y
      case .landscapeRight: -g.y
      case .portraitUpsideDown: -g.x
      default: g.x
      }
    if neutral == nil { neutral = raw }
    let delta = raw - (neutral ?? 0)
    let deadzone = 0.055
    let fullScale = 0.42
    let target: Double
    if abs(delta) <= deadzone {
      target = 0
    } else {
      let sign = delta >= 0 ? 1.0 : -1.0
      let norm = min(1.0, (abs(delta) - deadzone) / (fullScale - deadzone))
      // Slightly progressive curve for fine lane corrections + crisp full lean
      target = sign * pow(norm, 1.15)
    }
    steer += (target - steer) * 0.32
    return steer
  }
}

// Rotate only the scene presenting Moto. A share sheet must not release the
// orientation while the match is still mounted underneath it.
struct MotoOrientation: UIViewControllerRepresentable {
  func makeUIViewController(context: Context) -> Rotation { Rotation() }
  func updateUIViewController(_ controller: Rotation, context: Context) {}
  static func dismantleUIViewController(_ controller: Rotation, coordinator: ()) {
    controller.restore()
  }

  final class Rotation: UIViewController {
    weak var window: UIWindow?
    var previous: UIInterfaceOrientationMask = .portrait

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      guard window == nil, let host = view.window, let scene = host.windowScene else { return }
      window = host
      let original = scene.effectiveGeometry.interfaceOrientation
      previous = original.isLandscape ? .landscape : .portrait
      ArenaOrientation.motorcycle.add(host)
      update(host, .landscape)
    }

    func restore() {
      guard let window else { return }
      ArenaOrientation.motorcycle.remove(window)
      update(window, previous)
      self.window = nil
    }

    private func update(_ host: UIWindow, _ mask: UIInterfaceOrientationMask) {
      host.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      host.rootViewController?.presentedViewController?
        .setNeedsUpdateOfSupportedInterfaceOrientations()
      host.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
    }
  }
}
