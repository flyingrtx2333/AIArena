import SwiftUI

// Shared by the lobby and both replay hosts. Keep the dialog outside scrolling
// game content and outside SpriteView so opening it never rebuilds the stage.
extension View {
  func arenaDialog<Panel: View>(
    presented: Bool, @ViewBuilder panel: () -> Panel
  ) -> some View {
    self.allowsHitTesting(!presented)
      .accessibilityHidden(presented)
      .ignoresSafeArea(presented ? .keyboard : [])
      .overlay {
        if presented { panel().transition(.opacity) }
      }
  }
}

struct ArenaDialog<Content: View>: View {
  let title: String
  var game: Game?
  var width: CGFloat = 520
  var height: CGFloat = 740
  let close: () -> Void
  @ViewBuilder var content: () -> Content
  @Environment(\.accessibilityReduceTransparency) private var solid
  @AccessibilityFocusState private var focused: Bool

  var body: some View {
    GeometryReader { geo in
      let inset: CGFloat = geo.size.height < 480 ? 6 : 14
      ZStack {
        Rectangle()
          .fill(.ultraThinMaterial)
          .overlay(Color(rgb: 0x03060c).opacity(solid ? 1 : 0.72))
          .ignoresSafeArea()
          .onTapGesture(perform: close)
          .accessibilityHidden(true)
        VStack(spacing: 0) {
          HStack(spacing: 9) {
            if let game { GameIcon(game: game) }
            Text(title).font(.headline).accessibilityAddTraits(.isHeader)
              .accessibilityFocused($focused)
            Spacer(minLength: 0)
            Button(action: close) {
              Image(systemName: "xmark").font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color.slate)
                .frame(width: 44, height: 44).contentShape(Rectangle())
            }.accessibilityLabel(tr("关闭", "Close")).accessibilityIdentifier("dialog-close")
              .keyboardShortcut(.cancelAction)
          }.padding(.leading, 16).padding(.trailing, 3)
            .padding(.top, geo.size.height < 480 ? 0 : 4)
          content()
        }
        .frame(
          width: max(1, min(geo.size.width - 24, width)),
          height: max(1, min(geo.size.height - inset * 2, height)), alignment: .top
        )
        .background(Color(rgb: 0x0c1018))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.slate.opacity(0.34)))
        .shadow(color: .black.opacity(0.55), radius: 28, y: 12)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, close)
        .onAppear { focused = true }
      }
      .frame(width: geo.size.width, height: geo.size.height)
      .buttonStyle(.plain).foregroundStyle(Color(rgb: 0xf1f5f9)).tint(.ice)
      .environment(\.colorScheme, .dark)
    }
  }
}

extension Color {
  static let slate = Color(rgb: 0x9aaac1)
  static let rule = Color.slate.opacity(0.16)
}

struct ArenaChoices<Item: Hashable>: View {
  let title: String
  let items: [Item]
  let selection: Item
  let label: (Item) -> String
  var portrait: ((Item) -> String?)? = nil
  let close: () -> Void
  let select: (Item) -> Void

  var body: some View {
    ArenaDialog(title: title, width: 354, height: CGFloat(items.count) * 52 + 56, close: close) {
      ScrollViewReader { reader in
        ScrollView {
          VStack(spacing: 0) {
            ForEach(items, id: \.self) { item in
              let selected = selection == item
              Button {
                select(item)
                close()
              } label: {
                HStack(spacing: 12) {
                  if let model = portrait?(item) {
                    Portrait(model: model).frame(width: 34, height: 44)
                  }
                  Text(label(item)).font(.subheadline.weight(.semibold))
                  Spacer()
                  if selected { Image(systemName: "checkmark").bold() }
                }.foregroundStyle(selected ? Color.ice : .white)
                  .padding(.horizontal, 18).frame(minHeight: 52)
                  .background(selected ? Color.ice.opacity(0.09) : .clear)
                  .overlay(alignment: .top) { Color.rule.frame(height: 1) }
                  .contentShape(Rectangle())
              }
              .accessibilityAddTraits(selected ? .isSelected : [])
              .id(item)
            }
          }
        }.onAppear { reader.scrollTo(selection, anchor: .center) }
      }
    }
  }
}

struct SpeedDialog: View {
  let rates: [Double]
  let rate: Double
  let close: () -> Void
  let choose: (Double) -> Void
  var body: some View {
    ArenaChoices(
      title: tr("播放速度", "Playback speed"), items: rates, selection: rate,
      label: { String(format: "%g×", $0) }, close: close, select: choose)
  }
}

struct RecoveryDialog: View {
  let title: String
  let close: () -> Void
  let retry: () -> Void
  var restart: (() -> Void)? = nil

  var body: some View {
    ArenaDialog(title: title, width: 364, height: 118, close: close) {
      HStack(spacing: 12) {
        if let restart {
          Button(tr("重新开局", "Restart"), action: restart)
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        Button(action: retry) {
          Label(tr("重试", "Retry"), systemImage: "arrow.clockwise")
            .font(.subheadline.bold()).foregroundStyle(Color.ink)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Color.ice, in: RoundedRectangle(cornerRadius: 10))
        }
      }.padding(.horizontal, 14).padding(.top, 6)
    }
  }
}
