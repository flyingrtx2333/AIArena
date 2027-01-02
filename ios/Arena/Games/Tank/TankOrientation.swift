import SwiftUI

@MainActor final class ArenaOrientation: NSObject, UIApplicationDelegate {
  static let motorcycle = NSHashTable<UIWindow>.weakObjects()
  static let returning = NSHashTable<UIWindow>.weakObjects()

  func application(_ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
    if let window, Self.motorcycle.contains(window) { return .landscape }
    if let window, Self.returning.contains(window) { return .portrait }
    return .allButUpsideDown
  }
}

@MainActor final class TankPresentation {
  weak var window: UIWindow?

  func unlock() {
    guard let window, ArenaOrientation.returning.contains(window) else { return }
    ArenaOrientation.returning.remove(window)
    window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
  }

  func dismissed() {
    guard let window, let scene = window.windowScene else { return }
    ArenaOrientation.returning.add(window)
    window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in }
  }
}

// Ask the window that presented the match. Rotation lock and windowed scenes
// can decline the request, so the portrait arrangement is always usable.
struct TankOrientation: UIViewControllerRepresentable {
  let presentation: TankPresentation
  let toggle: Int
  func makeUIViewController(context: Context) -> Rotation {
    let vc = Rotation()
    vc.presentation = presentation
    return vc
  }
  func updateUIViewController(_ vc: Rotation, context: Context) {
    if vc.toggle != toggle {
      vc.toggle = toggle
      vc.rotate()
    }
  }
  final class Rotation: UIViewController {
    weak var scene: UIWindowScene?
    var toggle = 0
    weak var presentation: TankPresentation?
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      guard scene == nil, traitCollection.userInterfaceIdiom == .phone,
        let window = view.window, let current = window.windowScene else { return }
      presentation?.window = window
      presentation?.unlock()
      scene = current
      if current.interfaceOrientation.isPortrait { request(.landscape) }
    }
    func rotate() {
      if scene == nil { scene = view.window?.windowScene }
      request(scene?.interfaceOrientation.isLandscape == true ? .portrait : .landscape)
    }
    private func request(_ mask: UIInterfaceOrientationMask) {
      scene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
    }
  }
}
