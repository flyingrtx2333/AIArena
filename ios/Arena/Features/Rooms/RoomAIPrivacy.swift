import SwiftUI

struct RoomAIPrivacy: Identifiable, Equatable {
  let id: String
  let providers: [String]
  let allowed: Bool
  let waiting: Int

  init?(_ room: Field) {
    let privacy = room["aiPrivacy"]
    guard !room["me"].text.isEmpty, !privacy["scope"].text.isEmpty,
      !privacy["providers"].strings.isEmpty else { return nil }
    id = privacy["scope"].text
    providers = privacy["providers"].strings
    allowed = privacy["allowed"].flag
    waiting = privacy["waiting"].int
  }

  var arguments: [String: Any] { ["scope": id, "allow": !allowed] }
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
        VStack(alignment: .leading, spacing: 16) {
          Label(info.providers.joined(separator: " · "), systemImage: "network")
            .font(.headline).accessibilityIdentifier("ai-recipients")
          Text(tr("为了让 AI 决策和回复，游戏厅会向上述服务及其接入的模型提供商发送你的房间昵称、席位、局面、行动，以及该 AI 可见的发言（含阵营交流和赛后讨论）。",
                  "To make moves and reply, the services above and their model providers receive your room nickname, seat, game state, moves and messages visible to the AI, including team chat and post-game discussion."))
          Text(tr("不会发送登录凭证、邮箱或举报材料。请勿在发言中透露个人隐私。",
                  "We exclude login credentials, account email and reports. Keep personal details out of chat."))
          Text(tr("授权仅适用于本房间及上述服务，包含再来一局。所有玩家同意后才能使用在线 AI。可在房间成员中撤回，撤回会停止后续发送，已发出的请求无法收回。",
                  "Permission covers this room and these services, including rematches. Everyone must agree to use online AI. Withdraw in Room members to stop future requests. Requests already sent cannot be recalled."))
          Link(tr("隐私政策", "Privacy policy"), destination: Hub.origin.appendingPathComponent("ios/privacy"))
        }.frame(maxWidth: .infinity, alignment: .leading).padding()
      }
      .navigationTitle(tr("第三方 AI 授权", "Third-party AI access"))
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .bottom) {
        VStack(spacing: 8) {
          Button {
            dismiss()
            confirm()
          } label: {
            Text(info.allowed ? tr("撤回授权", "Withdraw permission") : tr("同意并授权", "Allow sharing"))
              .frame(maxWidth: .infinity).padding(.vertical, 6)
          }.buttonStyle(.borderedProminent).tint(info.allowed ? Color.red : .blue)
            .accessibilityIdentifier("ai-consent-confirm")
          Button(info.allowed ? tr("取消", "Cancel") : tr("暂不同意", "Decline")) { dismiss() }
            .frame(minHeight: 44).accessibilityIdentifier("ai-consent-cancel")
        }.padding(.horizontal).padding(.top, 10).background(.regularMaterial)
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
      FlagGoldButton(title: tr("查看并确认 AI 授权", "Review AI access"), icon: "hand.raised.fill",
                     disabled: reviewAI == nil) { reviewAI?() }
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
