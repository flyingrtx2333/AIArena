import SwiftUI

// Full-screen games and rooms hide the navigation bar. Keep the middle of
// the screen available for the board, the timeline and horizontal lists.
struct ArenaBackSwipe {
  static let margin: CGFloat = 22
  let side: Edge
  let progress: CGFloat
  let committed: Bool

  init?(width: CGFloat, start: CGFloat, drag: CGSize, predicted: CGSize) {
    guard width > 0 else { return nil }
    if start <= Self.margin {
      side = .leading
    } else if start >= width - Self.margin {
      side = .trailing
    } else {
      return nil
    }
    let direction: CGFloat = side == .leading ? 1 : -1
    let distance = direction * drag.width
    guard distance > 0, distance > abs(drag.height) * 1.5 else { return nil }
    let target = min(104, max(64, width * 0.2))
    progress = min(1, distance / target)
    committed = distance >= target || (distance >= 42 && direction * predicted.width >= target * 1.5)
  }
}

private struct ArenaSwipeBack: ViewModifier {
  let enabled: Bool
  let back: () -> Void
  @State private var swipe: ArenaBackSwipe?
  @Environment(\.accessibilityReduceMotion) private var reduce

  @ViewBuilder private func gesture(_ content: Content) -> some View {
    if #available(iOS 18, *) {
      content
        .background(Color.clear.contentShape(Rectangle()).ignoresSafeArea(.container, edges: .horizontal))
        .gesture(EdgePan(enabled: enabled, swipe: $swipe, back: back))
    } else {
      // iOS 17 has no UIGestureRecognizerRepresentable. Keep drag recognition
      // on the two margins only, so a row underneath cannot fire when released.
      content.overlay {
        if enabled {
          GeometryReader { geo in
            HStack(spacing: 0) {
              margin(width: geo.size.width, left: true)
              Spacer(minLength: 0)
              margin(width: geo.size.width, left: false)
            }
          }.ignoresSafeArea(.container, edges: .horizontal)
        }
      }
    }
  }

  private func margin(width: CGFloat, left: Bool) -> some View {
    Color.clear.frame(width: 18).contentShape(Rectangle())
      .gesture(DragGesture(minimumDistance: 14).onEnded { value in
        let move = ArenaBackSwipe(width: width, start: left ? 0 : width,
          drag: value.translation, predicted: value.predictedEndTranslation)
        if move?.committed == true { back() }
      })
      .accessibilityHidden(true)
  }

  func body(content: Content) -> some View {
    gesture(content)
      .overlay {
        if let swipe, enabled {
          let left = swipe.side == .leading
          Image(systemName: left ? "chevron.left" : "chevron.right")
            .font(.system(size: 17, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: 38, height: 38)
            .background(.ultraThinMaterial, in: Circle())
            .background(.black.opacity(0.6), in: Circle())
            .opacity(0.5 + 0.5 * swipe.progress)
            .offset(x: (left ? 1 : -1) * (reduce ? 10 : -16 + 32 * swipe.progress))
            .frame(maxWidth: .infinity, alignment: left ? .leading : .trailing)
            .allowsHitTesting(false).accessibilityHidden(true)
        }
      }
  }
}

@available(iOS 18, *)
private struct EdgePan: UIGestureRecognizerRepresentable {
  let enabled: Bool
  @Binding var swipe: ArenaBackSwipe?
  let back: () -> Void

  // A simultaneous DragGesture can both go back and open a replay under the
  // finger. Recognize only inward pans and cancel the pressed control first.
  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    private var start: CGFloat = 0

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      guard let window = touch.window else { return false }
      start = touch.location(in: window).x
      return min(start, window.bounds.width - start) <= ArenaBackSwipe.margin
    }

    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
      guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
      return motion(pan) != nil
    }

    func motion(_ pan: UIPanGestureRecognizer) -> ArenaBackSwipe? {
      guard let window = pan.view?.window else { return nil }
      let move = pan.translation(in: window)
      let velocity = pan.velocity(in: window)
      return ArenaBackSwipe(width: window.bounds.width, start: start,
        drag: CGSize(width: move.x, height: move.y),
        predicted: CGSize(width: move.x + 0.15 * velocity.x, height: move.y))
    }
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
    let pan = UIPanGestureRecognizer()
    pan.maximumNumberOfTouches = 1
    pan.cancelsTouchesInView = true
    pan.delegate = context.coordinator
    pan.isEnabled = enabled
    return pan
  }

  func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
    pan.isEnabled = enabled
  }

  func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
    switch pan.state {
    case .began, .changed: swipe = context.coordinator.motion(pan)
    case .ended:
      swipe = nil
      if enabled && context.coordinator.motion(pan)?.committed == true { back() }
    default: swipe = nil
    }
  }
}

extension View {
  func arenaSwipeBack(enabled: Bool = true, _ back: @escaping () -> Void) -> some View {
    modifier(ArenaSwipeBack(enabled: enabled, back: back))
  }
}
