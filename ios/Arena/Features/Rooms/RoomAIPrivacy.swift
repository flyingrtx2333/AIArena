import SwiftUI

struct RoomAIPrivacy: Identifiable, Equatable {
  let id: String
  let providers: [String]
  let accountScope: String
  let allowed: Bool
  let waiting: Int

  init?(_ room: Field) {
    let privacy = room["aiPrivacy"]
    guard !room["me"].text.isEmpty, !privacy["scope"].text.isEmpty,
      !privacy["providers"].strings.isEmpty else { return nil }
    id = privacy["scope"].text
    providers = privacy["providers"].strings
    accountScope = privacy["accountScope"].text
    allowed = privacy["allowed"].flag
    waiting = privacy["waiting"].int
  }

  var arguments: [String: Any] {
    var fields: [String: Any] = ["scope": id, "allow": !allowed]
    if !accountScope.isEmpty { fields["accountScope"] = accountScope }
    return fields
  }

  var coverage: String {
    if accountScope.isEmpty {
      return tr("授权仅适用于本房间及上述服务，包含再来一局。在「成员」中撤回后，本房间将停止发送新请求。",
                "Permission covers these services in this room, including rematches. Withdraw in Room members to stop new requests here.")
    }
    return tr("本账号在所有游戏和设备上共用上述服务的授权。新增服务需另行确认。在「成员」中撤回后，所有房间都会停止向上述服务发送新请求。",
              "This account shares permission for the listed services across games and devices. New services require approval. Withdraw in Room members to stop new requests to these services in all rooms.")
  }

  var title: String {
    if !allowed { return tr("查看第三方 AI 授权", "Review third-party AI access") }
    if waiting > 0 { return tr("等待 \(waiting) 人授权", "Waiting for \(waiting) to agree") }
    return tr("管理第三方 AI 授权", "Manage third-party AI access")
  }
}

struct RoomAIPrivacySheet: View {
  let info: RoomAIPrivacy
  let confirm: () -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Label(info.providers.joined(separator: " · "), systemImage: "network")
            .font(.headline).foregroundStyle(Color.ice).padding(.vertical, 10).accessibilityIdentifier("ai-recipients")
          Text(tr("为了让 AI 决策和回复，游戏厅会向上述服务及其接入的模型提供商发送你的房间昵称、席位、局面、行动，以及该 AI 可见的发言（含阵营交流和赛后讨论）。",
                  "To make moves and reply, the services above and their model providers receive your room nickname, seat, game state, moves and messages visible to the AI, including team chat and post-game discussion."))
          Text(tr("不会发送登录凭证、邮箱或举报材料。请勿在发言中透露个人隐私。",
                  "We exclude login credentials, account email and reports. Keep personal details out of chat."))
          Text(info.coverage)
          Text(tr("全员同意后才能使用在线 AI。已发出的请求无法收回。",
                  "Everyone must agree to use online AI. Sent requests cannot be recalled."))
          Link(tr("隐私政策", "Privacy policy"), destination: Hub.origin.appendingPathComponent("ios/privacy"))
        }.font(.body).lineSpacing(4).frame(maxWidth: .infinity, alignment: .leading).padding(20)
      }
      .background(Color.ink.ignoresSafeArea())
      .navigationTitle(tr("第三方 AI 授权", "Third-party AI access"))
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .bottom) {
        HStack(spacing: 12) {
          Button(info.allowed ? tr("取消", "Cancel") : tr("暂不同意", "Decline")) { dismiss() }
            .buttonStyle(ArenaAction(primary: false)).accessibilityIdentifier("ai-consent-cancel")
          Button(role: info.allowed ? .destructive : nil) {
            dismiss()
            confirm()
          } label: {
            Text(info.allowed ? tr("撤回授权", "Withdraw permission") : tr("同意并授权", "Allow sharing"))
              .padding(.horizontal, 4).frame(minHeight: 32)
          }.buttonStyle(ArenaAction())
            .accessibilityIdentifier("ai-consent-confirm")
        }.font(.subheadline).padding(.horizontal).padding(.vertical, 8).background(.regularMaterial)
      }
    }
  }
}

private struct ReviewAIKey: EnvironmentKey {
  static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
  var reviewAI: (() -> Void)? {
    get { self[ReviewAIKey.self] }
    set { self[ReviewAIKey.self] = newValue }
  }
}

enum RoomStartPermission: Equatable {
  case review, waiting(Int), ready

  init(_ room: Field) {
    guard let info = RoomAIPrivacy(room) else {
      self = room["aiPrivacy"].exists ? .waiting(0) : .ready
      return
    }
    if !info.allowed { self = .review }
    else if info.waiting > 0 { self = .waiting(info.waiting) }
    else { self = .ready }
  }
}

struct RoomStartButton: View {
  let room: Field
  let title: String
  var icon: String?
  var minHeight: CGFloat = 48
  var fontSize: CGFloat = 16
  var disabled = false
  let action: () -> Void
  @Environment(\.reviewAI) private var reviewAI

  var body: some View {
    switch RoomStartPermission(room) {
    case .review:
      FlagGoldButton(title: title, icon: icon, minHeight: minHeight, fontSize: fontSize,
                     disabled: disabled || reviewAI == nil) { reviewAI?() }
        .accessibilityIdentifier("room-start-review")
    case let .waiting(count):
      FlagGoldButton(title: count > 0
        ? tr("等待 \(count) 人授权", "Waiting for \(count) to agree")
        : tr("正在确认授权", "Checking AI access"), icon: "hourglass", disabled: true) {}
    case .ready:
      FlagGoldButton(title: title, icon: icon, minHeight: minHeight, fontSize: fontSize,
                     disabled: disabled, action: action)
    }
  }
}
