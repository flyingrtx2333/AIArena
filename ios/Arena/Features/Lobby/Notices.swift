import SwiftUI

struct ArenaNotice: Identifiable, Hashable {
  enum Style: String { case sheet, card, banner }
  enum Action: String {
    case dismiss, play, credits, game
    var label: String {
      switch self {
      case .dismiss: tr("知道了", "Got it")
      case .play: tr("开始体验", "Start playing")
      case .credits: tr("领取积分", "Claim credits")
      case .game: tr("前往游戏", "Go to game")
      }
    }
  }

  let id, title, body, image, frequency: String
  let revision, seen, end: Int
  let style: Style
  let action: Action
  let game: Game?

  init?(_ row: Field) {
    guard let style = Style(rawValue: row["style"].text), let action = Action(rawValue: row["action"].text),
      !row["id"].text.isEmpty, !row["title"].text.isEmpty, !row["body"].text.isEmpty,
      ["once", "daily", "launch"].contains(row["frequency"].text) else { return nil }
    self.style = style
    self.action = action
    id = row["id"].text
    title = row["title"].text
    body = row["body"].text
    image = row["image"].text
    frequency = row["frequency"].text
    revision = row["revision"].int
    seen = row["seen"].int
    end = row["end"].int
    game = Game(rawValue: row["game"].text)
    if action == .game && game?.isPlayerGame != true { return nil }
  }

  func shouldShow(lastRead: Int, now: Int) -> Bool {
    guard end == 0 || now < end else { return false }
    let last = max(lastRead, seen)
    if frequency == "launch" || last == 0 { return true }
    return frequency == "daily" && (last + 28800) / 86400 < (now + 28800) / 86400
  }
}

@MainActor @Observable final class LobbyNotices {
  private let defaults: UserDefaults
  private var attempted = false
  private var interrupted = false
  private var offset = 0
  private var localReads = Set<String>()
  private(set) var current: ArenaNotice?
  var expanded = false
  private(set) var items: [ArenaNotice] = []
  private(set) var loading = false
  private(set) var failed = false
  var center = false
  var pending: ArenaNotice?

  init(defaults: UserDefaults) { self.defaults = defaults }

  private var now: Int { Int(Date().timeIntervalSince1970) + offset }
  private var context: [String: Any] {
    ["version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
     "build": Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""]
  }

  func interrupt() {
    interrupted = true
    current = nil
    expanded = false
  }

  private func readKey(_ notice: ArenaNotice, _ account: PlayerAccount) -> String {
    "notice.read.\(account.ref).\(notice.id)"
  }

  func hasRead(_ notice: ArenaNotice, _ account: PlayerAccount) -> Bool {
    let key = readKey(notice, account)
    return notice.seen > 0 || localReads.contains(key) || defaults.integer(forKey: key) > 0
  }

  private func request(_ account: PlayerAccount, _ data: [String: Any]) async throws -> Field {
    #if DEBUG && targetEnvironment(simulator)
      if let fixture = ProcessInfo.processInfo.environment["ARENA_NOTICE_FIXTURE"] {
        return Field(try JSONSerialization.jsonObject(with: Data(fixture.utf8)))
      }
    #endif
    return try await account.post("member/notices", data)
  }

  private func fetch(_ account: PlayerAccount) async throws -> [ArenaNotice] {
    let data = try await request(account, context)
    try Task.checkCancellation()
    guard data["items"].exists, data["now"].int > 0 else { throw ArenaError.invalid }
    offset = data["now"].int - Int(Date().timeIntervalSince1970)
    return data["items"].rows.compactMap(ArenaNotice.init)
  }

  func launch(_ account: PlayerAccount) async {
    guard !attempted, !interrupted else { return }
    attempted = true
    let start = ContinuousClock.now
    do {
      async let response = fetch(account)
      try await Task.sleep(for: .milliseconds(420))
      let rows = try await response
      guard !Task.isCancelled, !interrupted, start.duration(to: .now) < .seconds(3) else { return }
      current = rows.first {
        $0.shouldShow(lastRead: defaults.integer(forKey: readKey($0, account)), now: now)
      }
    } catch { /* Startup stays usable with old servers or a failed connection. */ }
  }

  func reload(_ account: PlayerAccount) async {
    let ref = account.ref
    items = []
    loading = true
    failed = false
    defer { loading = false }
    do {
      let rows = try await fetch(account)
      if account.ref == ref { items = rows }
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }

  func track(_ item: ArenaNotice, _ event: String, _ account: PlayerAccount) {
    if event != "show" {
      let key = readKey(item, account)
      defaults.set(now, forKey: key)
      localReads.insert(key)
    }
    var data = context
    data["event"] = event
    data["id"] = item.id
    data["revision"] = item.revision
    if !account.usesCloud {
      let key = "notice.guest." + item.id
      let guest = defaults.string(forKey: key) ?? UUID().uuidString
      defaults.set(guest, forKey: key)
      data["guest"] = guest
    }
    let ref = account.ref
    Task {
      guard account.ref == ref else { return }
      _ = try? await request(account, data)
    }
  }
}

struct NoticeArt: View {
  let image: String
  var body: some View {
    if image == "beta" {
      Artwork(name: "notice-beta").aspectRatio(2, contentMode: .fit)
        .mask(LinearGradient(stops: [.init(color: .white, location: 0.86),
          .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
        .accessibilityHidden(true)
    } else if image == "gamepad" || image == "star" {
      Image(systemName: image == "star" ? "sparkle" : "gamecontroller")
        .resizable().scaledToFit().foregroundStyle(Color.ice)
        .shadow(color: .ice.opacity(0.57), radius: 9).frame(width: 58, height: 40)
        .accessibilityHidden(true)
    }
  }
}

struct NoticePopup: View {
  let item: ArenaNotice
  @Binding var expanded: Bool
  let finish: (Bool) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var visible = false
  @State private var drag: CGFloat = 0
  private var banner: Bool { item.style == .banner && !expanded }
  private var sheet: Bool { item.style == .sheet }
  private var navy: Color { Color(red: 0.03, green: 0.05, blue: 0.1) }

  private var close: some View {
    Button { finish(false) } label: {
      Image(systemName: "xmark").font(.system(size: 13, weight: .bold))
        .foregroundStyle(.white).frame(width: 29, height: 29)
        .background(.white.opacity(0.14), in: Circle()).frame(width: 44, height: 44)
    }.accessibilityLabel(tr("关闭", "Close")).accessibilityIdentifier("notice-close")
  }

  private var copy: some View {
    VStack(alignment: sheet ? .leading : .center, spacing: 12) {
      Text(item.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
      Text(item.body).font(.body).lineSpacing(4).foregroundStyle(.white.opacity(0.85))
    }.multilineTextAlignment(sheet ? .leading : .center)
      .frame(maxWidth: .infinity, alignment: sheet ? .leading : .center)
      .padding(.horizontal, 21).padding(.top, 8).padding(.bottom, 4).fixedSize(horizontal: false, vertical: true)
  }

  private var panel: some View {
    let shape = UnevenRoundedRectangle(topLeadingRadius: 27, bottomLeadingRadius: sheet ? 0 : 27,
                                       bottomTrailingRadius: sheet ? 0 : 27, topTrailingRadius: 27)
    return VStack(spacing: 0) {
      if sheet { Capsule().fill(.white.opacity(0.32)).frame(width: 43, height: 5).padding(.top, 10) }
      if item.image == "beta" && !typeSize.isAccessibilitySize {
        NoticeArt(image: item.image).frame(maxHeight: 190)
      } else {
        NoticeArt(image: typeSize.isAccessibilitySize ? "none" : item.image)
          .frame(maxWidth: .infinity, minHeight: 48, alignment: sheet ? .leading : .center)
          .padding(.horizontal, 22).padding(.top, 12)
      }
      ViewThatFits(in: .vertical) {
        copy
        ScrollView { copy }
      }
      Button { finish(true) } label: {
        Text(item.action.label).font(.headline).foregroundStyle(.black)
          .frame(maxWidth: .infinity, minHeight: 49)
          .background(sheet ? Color.ice : .white, in: RoundedRectangle(cornerRadius: 15))
      }.accessibilityIdentifier("notice-action").padding(.horizontal, 18).padding(.top, 18)
        .padding(.bottom, sheet ? 30 : 20)
    }.background(sheet ? Color.panel : navy)
      .overlay(alignment: .topTrailing) { close.padding(6) }
      .clipShape(shape)
      .overlay(shape.strokeBorder(.white.opacity(0.12)))
      .frame(maxWidth: sheet ? 520 : 356).padding(.horizontal, sheet ? 0 : 22)
      .padding(.vertical, sheet ? 0 : 12)
  }

  private var strip: some View {
    HStack(alignment: .top, spacing: 0) {
      Button { withAnimation(reduced ? nil : .easeOut(duration: 0.2)) { expanded = true } } label: {
        HStack(spacing: 10) {
          if !typeSize.isAccessibilitySize && item.image != "none" {
            NoticeArt(image: item.image).frame(width: 60)
          }
          VStack(alignment: .leading, spacing: 5) {
            Text(item.title).font(.headline).lineLimit(2)
            Text(item.body).font(.subheadline).foregroundStyle(.white.opacity(0.82)).lineLimit(2)
          }.frame(maxWidth: .infinity, alignment: .leading)
        }.padding(.leading, 14).padding(.vertical, 16).contentShape(Rectangle())
      }.accessibilityIdentifier("notice-expand")
      close.padding(4)
    }.frame(maxWidth: 470).background(Color.panel, in: RoundedRectangle(cornerRadius: 22))
      .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(.white.opacity(0.2)))
      .shadow(radius: 16).padding(.horizontal, 12).padding(.top, 4)
  }

  var body: some View {
    ZStack(alignment: banner ? .top : sheet ? .bottom : .center) {
      if !banner { Color.black.opacity(0.64).ignoresSafeArea().contentShape(Rectangle()).onTapGesture {} }
      Group {
        if banner { strip } else { panel }
      }
      .offset(y: drag + (visible || reduced ? 0 : banner ? -26 : sheet ? 44 : 10))
      .scaleEffect(visible || reduced || sheet || banner ? 1 : 0.96)
      .simultaneousGesture(DragGesture(minimumDistance: 16).onChanged { value in
        if banner || (sheet && (value.startLocation.y < 60 || (!typeSize.isAccessibilitySize && item.body.count < 100))) {
          drag = banner ? min(0, value.translation.height) : max(0, value.translation.height)
        }
      }.onEnded { _ in
        if abs(drag) > 48 { finish(false) }
        else { withAnimation(reduced ? nil : .easeOut(duration: 0.18)) { drag = 0 } }
      })
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: banner ? .top : sheet ? .bottom : .center)
    }.ignoresSafeArea(.container, edges: sheet ? .bottom : [])
      .buttonStyle(.plain).foregroundStyle(.white)
      .opacity(visible ? 1 : 0)
      .onAppear { withAnimation(.easeOut(duration: reduced ? 0.12 : 0.26)) { visible = true } }
      .accessibilityAction(.escape) { finish(false) }
      .task(id: banner && !voiceOver) {
        guard banner, !voiceOver else { return }
        do { try await Task.sleep(for: .seconds(7)) } catch { return }
        if !Task.isCancelled { finish(false) }
      }
  }
}

struct NoticeCenter: View {
  let library: Library
  private var store: LobbyNotices { library.notices }
  @State private var detail: ArenaNotice?
  var body: some View {
    NavigationStack {
      Group {
        if store.loading && store.items.isEmpty {
          ProgressView()
        } else if store.failed {
          ContentUnavailableView {
            Label(tr("公告加载失败", "Couldn’t load notices"), systemImage: "wifi.exclamationmark")
          } actions: {
            Button(tr("重试", "Retry")) { Task { await store.reload(library.account) } }
          }
        } else if store.items.isEmpty {
          ContentUnavailableView(tr("暂无公告", "No notices"), systemImage: "megaphone")
        } else {
          List(store.items) { item in
            Button {
              detail = item
              store.track(item, "read", library.account)
            } label: {
              HStack(spacing: 12) {
                Image(systemName: "megaphone").foregroundStyle(Color.ice)
                  .frame(width: 40, height: 40).background(Color.ice.opacity(0.1), in: Circle())
                VStack(alignment: .leading, spacing: 7) {
                  Text(item.title).font(.headline)
                  Text(item.body).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                Spacer()
                if !store.hasRead(item, library.account) {
                  Circle().fill(Color.ice).frame(width: 8, height: 8)
                    .accessibilityLabel(tr("未读", "Unread"))
                }
                Image(systemName: "chevron.right").foregroundStyle(.secondary)
              }
            }.buttonStyle(.plain).padding(.vertical, 6).listRowBackground(Color.panel).accessibilityIdentifier("notice-" + item.id)
          }.refreshable { await store.reload(library.account) }
        }
      }
      .arenaForm()
      .navigationTitle(tr("公告中心", "Notices")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        Button(tr("完成", "Done")) { store.center = false }
      }
      .navigationDestination(item: $detail) { item in
        ScrollView {
          VStack(alignment: .leading, spacing: 20) {
            NoticeArt(image: item.image)
            Text(item.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Text(item.body).lineSpacing(5)
            Button(item.action.label) {
              store.track(item, "click", library.account)
              store.pending = item
              store.center = false
            }.buttonStyle(FormSubmitStyle())
          }.padding(20).frame(maxWidth: 620, alignment: .leading)
        }.background(Color.ink.ignoresSafeArea())
      }
    }.task(id: library.account.ref) { await store.reload(library.account) }
  }
}
