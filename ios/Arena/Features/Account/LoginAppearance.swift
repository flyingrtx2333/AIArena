import SwiftUI

/// The same cast and moonlit hall as the game, cropped to fit above the form.
struct LoginArtwork: View {
  static let backdrop = Color.ink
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
            HStack(spacing: unit * 0.15) {
              Portrait(model: "tangli")
              Portrait(model: "xiaobai", flip: true)
            }
            .frame(width: unit * 0.94, height: unit * 0.53)
            .padding(.top, height * 0.19)
            Portrait(model: "xiaoyu")
              .frame(width: unit * 0.465, height: unit * 0.62)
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
    .background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
    .overlay {
      RoundedRectangle(cornerRadius: 16)
        .strokeBorder(focused ? Color.ice : .white.opacity(0.09), lineWidth: focused ? 1.5 : 1)
        .allowsHitTesting(false)
    }
  }
}

typealias LoginSubmitStyle = ArenaAction
