import SwiftUI

// Ask the window that presented the match. Rotation lock and windowed scenes
// can decline the request, so the portrait arrangement is always usable.
struct TankOrientation: UIViewControllerRepresentable {
  let toggle: Int
  func makeUIViewController(context: Context) -> Rotation {
    Rotation()
  }
  func updateUIViewController(_ vc: Rotation, context: Context) {
    if vc.toggle != toggle {
      vc.toggle = toggle
      vc.rotate()
    }
  }
  static func dismantleUIViewController(_ vc: Rotation, coordinator: ()) {
    vc.restore()
  }

  final class Rotation: UIViewController {
    weak var scene: UIWindowScene?
    var toggle = 0
    var previous: UIInterfaceOrientation?
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      guard previous == nil, traitCollection.userInterfaceIdiom == .phone,
        let window = view.window?.windowScene else { return }
      scene = window
      previous = window.interfaceOrientation
      if previous?.isPortrait == true { request(.landscape) }
    }
    func rotate() {
      if scene == nil { scene = view.window?.windowScene }
      request(scene?.interfaceOrientation.isLandscape == true ? .portrait : .landscape)
    }
    func restore() {
      guard let previous, previous.isPortrait, scene?.interfaceOrientation.isLandscape == true else {
        return
      }
      request(.portrait)
    }
    private func request(_ mask: UIInterfaceOrientationMask) {
      scene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
    }
  }
}
