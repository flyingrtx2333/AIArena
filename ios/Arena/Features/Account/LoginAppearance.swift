import SwiftUI

/// The same cast and moonlit hall as the game, cropped to fit above the form.
struct LoginArtwork: View {
  static let backdrop = Color(rgb: 0x080e19)
  let height: CGFloat

  var body: some View {
    Color.clear.frame(height: height)
      .overlay(alignment: .bottom) {
        GeometryReader { geometry in
          let width = geometry.size.width
          let height = geometry.size.height
          let unit = min(width, height * 1.58)
          ZStack(alignment: .top) {
            Image(uiImage: UIImage(named: "hall.webp") ?? UIImage()).resizable().scaledToFill()
              .frame(width: width, height: height)
              .blur(radius: 1.3)
              .overlay(Self.backdrop.opacity(0.32))
            HStack(spacing: unit * 0.13) {
              Portrait(model: "qwen")
              Portrait(model: "claude", pose: 2)
            }
            .frame(width: unit * 0.91, height: unit * 0.56)
            .padding(.top, height * 0.19)
            Portrait(model: "deepseek", pose: 3)
              .frame(width: unit * 0.48, height: unit * 0.72)
              .shadow(color: Self.backdrop.opacity(0.55), radius: 10)
              .padding(.top, height * 0.075)
          }
          .frame(width: width, height: height, alignment: .top)
          .clipped()
          .overlay {
            LinearGradient(stops: [
              .init(color: Self.backdrop.opacity(0.28), location: 0),
              .init(color: .clear, location: 0.32),
              .init(color: Self.backdrop.opacity(0.16), location: 0.53),
              .init(color: Self.backdrop.opacity(0.87), location: 0.80),
              .init(color: Self.backdrop, location: 0.89),
            ], startPoint: .top, endPoint: .bottom)
          }
        }
        .frame(height: height + 58)
        .allowsHitTesting(false).accessibilityHidden(true)
      }
      .overlay(alignment: .bottom) {
        AppWordmark(size: height < 150 ? 32 : 40)
          .shadow(color: .black.opacity(0.65), radius: 8, y: 2)
          .padding(.bottom, 8)
      }
  }
}

struct LoginInput<Content: View>: View {
  let icon: String
  let focused: Bool
  @ViewBuilder var content: Content

  var body: some View {
    HStack(spacing: 11) {
      Image(systemName: icon)
        .foregroundStyle(focused ? Color.ice : Color.slate)
        .frame(width: 22).accessibilityHidden(true)
      content
    }
    .padding(.leading, 15).padding(.trailing, 10).frame(minHeight: 54)
    .background(Color(rgb: 0x131e2e), in: RoundedRectangle(cornerRadius: 16))
    .overlay {
      RoundedRectangle(cornerRadius: 16)
        .strokeBorder(focused ? Color.ice : .white.opacity(0.09), lineWidth: focused ? 1.5 : 1)
        .allowsHitTesting(false)
    }
  }
}

struct LoginSubmitStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label.font(.headline).frame(maxWidth: .infinity, minHeight: 52)
      .foregroundStyle(enabled ? LoginArtwork.backdrop : Color(rgb: 0x99c6d7))
      .background(
        LinearGradient(colors: enabled ? [.lagoon, .ice] : [Color(rgb: 0x16323f), Color(rgb: 0x193349)],
                       startPoint: .leading, endPoint: .trailing),
        in: RoundedRectangle(cornerRadius: 16)
      )
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.78 : 1)
  }
}
