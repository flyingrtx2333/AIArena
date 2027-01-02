import SwiftUI

extension Color {
  static let ink = Color(rgb: 0x0b0c10)
  static let raised = Color(rgb: 0x23252d)
  static let hairline = Color.white.opacity(0.09)
  static let panel = Color(rgb: 0x181a20)
  static let ice = Color(rgb: 0x89e2f2)
  static let dim = Color(rgb: 0xabaebb)
  static func seat(_ s: String) -> Color { Color(uiColor: Team.color(s)) }
}

extension View {
  /// Apply to the label, so the complete area belongs to the button.
  func arenaTarget() -> some View {
    frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
  }

  func arenaSurface(_ radius: CGFloat = 18) -> some View {
    background(Color.panel, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
        .strokeBorder(Color.hairline, lineWidth: 0.6).allowsHitTesting(false))
  }

  func arenaForm() -> some View {
    scrollContentBackground(.hidden)
      .background(Color.ink.ignoresSafeArea())
      .environment(\.defaultMinListRowHeight, 48)
      .tint(Color.ice)
  }

  func arenaDock() -> some View {
    padding(.horizontal, 16).padding(.vertical, 10)
      .background(.regularMaterial, ignoresSafeAreaEdges: .bottom)
      .overlay(alignment: .top) { Color.hairline.frame(height: 0.5) }
  }

  func plate(_ radius: CGFloat = 18) -> some View {
    arenaSurface(radius)
  }
  func mono(_ size: CGFloat = 12) -> some View {
    font(.system(size: size, weight: .bold, design: .monospaced))
  }
}

struct ArenaAction: ButtonStyle {
  var primary = true
  @Environment(\.isEnabled) private var enabled
  @Environment(\.accessibilityReduceMotion) private var reduce
  func makeBody(configuration: Configuration) -> some View {
    let destructive = configuration.role == .destructive
    return configuration.label.font(.subheadline.weight(.semibold))
      .multilineTextAlignment(.center).padding(.horizontal, 8).padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: 48)
      .foregroundStyle(enabled ? (destructive ? Color.red : primary ? Color.ink : .white) : Color.dim)
      .background(primary && enabled && !destructive ? Color.ice : Color.raised, in: RoundedRectangle(cornerRadius: 14))
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.8 : 1)
      .scaleEffect(configuration.isPressed && !reduce ? 0.98 : 1)
      .animation(reduce ? nil : .easeOut(duration: 0.14), value: configuration.isPressed)
  }
}

typealias FormSubmitStyle = ArenaAction
