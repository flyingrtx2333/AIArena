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
      .arenaSwipeBack(close)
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

struct ReplaySpeedButton: View {
  static let rates: [Double] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4, 6, 8]
  let rate: Double
  let pause: () -> Void
  let close: () -> Void
  let choose: (Double) -> Void
  @State private var presented = false

  var body: some View {
    Button {
      pause()
      presented = true
    } label: {
      Text(String(format: "%g×", rate)).mono(13).frame(width: 48, height: 36)
        .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 9))
        .frame(minHeight: 44)
    }
    .accessibilityIdentifier("stage-speed")
    .accessibilityHint(tr("播放速度", "Playback speed"))
    .onChange(of: presented) { _, open in if !open { close() } }
    .popover(isPresented: $presented) {
      VStack(alignment: .leading, spacing: 8) {
        Text(tr("播放速度", "Playback speed")).font(.subheadline.bold())
          .foregroundStyle(Color.slate).accessibilityAddTraits(.isHeader)
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: 4), spacing: 5) {
          ForEach(Self.rates, id: \.self) { value in
            let selected = value == rate
            Button {
              choose(value)
              presented = false
            } label: {
              Text(String(format: "%g×", value)).mono(14)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(selected ? Color.ink : .white)
                .background(selected ? Color.ice : .white.opacity(0.07), in: RoundedRectangle(cornerRadius: 8))
            }.accessibilityAddTraits(selected ? .isSelected : [])
              .accessibilityIdentifier("stage-rate-\(value)")
          }
        }
      }
      .padding(12).frame(width: 268).buttonStyle(.plain)
      .presentationBackground(Color(rgb: 0x10192c))
      .presentationCompactAdaptation(.popover)
    }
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
