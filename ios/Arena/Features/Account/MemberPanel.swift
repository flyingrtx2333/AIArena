import AuthenticationServices
import Observation
import SwiftUI

struct PlayerFace: View {
  let avatar: String
  var size: CGFloat = 56
  static func photoURL(_ avatar: String) -> URL? {
    guard avatar.utf8.count == 39,
      avatar.range(of: #"^custom-[0-9a-f]{32}$"#, options: .regularExpression) != nil
    else { return nil }
    return Hub.origin.appendingPathComponent("api/avatars/" + avatar + ".png")
  }
  var initials = ""

  @ViewBuilder private var placeholder: some View {
    if let letter = initials.trimmingCharacters(in: .whitespacesAndNewlines).first {
      Text(String(letter)).font(.system(size: size * 0.46, weight: .semibold))
        .foregroundStyle(Color.ice)
    } else {
      Image(systemName: "person.fill").font(.system(size: size * 0.48)).foregroundStyle(Color.dim)
    }
  }

  var body: some View {
    Group {
      if let url = Self.photoURL(avatar) {
        AsyncImage(url: url) { phase in
          if let image = phase.image {
            image.resizable().scaledToFill()
          } else {
            placeholder
          }
        }.id(url)
      } else if avatar == "yi" {
        Artwork(name: "mark-yi", ext: "png").padding(size * 0.2)
      } else if avatar == "unassigned" || Cast.publicNames[avatar] != nil {
        Portrait(model: avatar)
      } else if !avatar.hasPrefix("custom-"), let image = Cast.portrait(avatar, 0) {
        // Only full-height character art needs the bust crop.
        Image(uiImage: image).resizable().scaledToFit()
          .frame(width: size * 1.1, height: size * 1.65).offset(y: size * 0.32)
      } else {
        placeholder
      }
    }
    .frame(width: size, height: size)
    .background(Color.ice.opacity(0.15))
    .clipShape(Circle()).overlay(Circle().stroke(Color.ice.opacity(0.45)))
  }
}

struct MemberCard: View {
  let account: PlayerAccount
  let action: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let showArt = !typeSize.isAccessibilitySize && account.status.isEmpty
    Button(action: action) {
      HStack(spacing: 14) {
        if account.signedIn {
          PlayerFace(avatar: account.profile["avatar"].text, size: 62)
        } else {
          Image("Mark").resizable().frame(width: 60, height: 60).clipShape(Circle())
            .overlay(Circle().stroke(Color.ice.opacity(0.4)))
        }
        VStack(alignment: .leading, spacing: 7) {
          HStack(spacing: 6) {
            Text(account.signedIn ? account.profile["name"].text : tr("登录 / 注册", "Sign in / Sign up"))
              .font(.title3.bold()).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
              .minimumScaleFactor(0.85)
            Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(Color.ice)
          }
          if !account.status.isEmpty {
            Text(account.status).foregroundStyle(.orange).font(.footnote)
          } else if account.isOwner {
            Label(tr("站主", "Site owner"), systemImage: "crown.fill")
              .font(.subheadline).foregroundStyle(Color.ice)
          } else if account.signedIn {
            Label(
              account.syncing ? tr("同步中", "Syncing") : tr("已同步", "Synced"),
              systemImage: account.syncing ? "arrow.triangle.2.circlepath" : "checkmark.icloud"
            ).font(.subheadline).foregroundStyle(Color.ice)
          } else {
            ViewThatFits(in: .horizontal) {
              Text(tr("Apple · 邮箱验证码 · 密码", "Apple · Email code · Password")).fixedSize()
              Text(tr("Apple · 邮箱", "Apple · Email"))
            }
            .font(.footnote).foregroundStyle(.white.opacity(0.78))
          }
        }
        Spacer(minLength: 0)
      }
      .padding(.leading, 18).padding(.trailing, showArt ? 106 : 18)
      .padding(.vertical, 18).frame(minHeight: 128)
      .background(alignment: .bottomTrailing) {
        if showArt {
          Portrait(model: "deepseek", pose: 3, flip: true)
            .frame(width: 126, height: 189).offset(x: 6, y: 51).accessibilityHidden(true)
        }
      }
      .background(LinearGradient(
        colors: [Color(red: 0.045, green: 0.10, blue: 0.15), Color(red: 0.08, green: 0.18, blue: 0.25),
                 Color(red: 0.24, green: 0.30, blue: 0.51)],
        startPoint: .leading, endPoint: .bottomTrailing))
      .clipShape(RoundedRectangle(cornerRadius: 22))
      .overlay(RoundedRectangle(cornerRadius: 22).stroke(.white.opacity(0.12)))
      .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityIdentifier("member-card")
  }
}

// Mail limits are per address across all purposes. Never share the code itself.
@Observable final class EmailCodeCooldown {
  fileprivate var deadlines: [String: Date] = [:]
}

struct LoginDraft {
  var identifier = "" {
    didSet {
      if Self.normalized(oldValue) != email { code = "" }
    }
  }
  var code = ""
  private let cooldowns: EmailCodeCooldown

  init(cooldowns: EmailCodeCooldown = EmailCodeCooldown()) {
    self.cooldowns = cooldowns
  }

  private static func normalized(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }
  var email: String { Self.normalized(identifier) }
  var validEmail: Bool {
    let value = email
    guard value.utf8.count <= 254, value.prefix(while: { $0 != "@" }).utf8.count <= 64 else { return false }
    // Same local part and domain label rules as member_mail.address.
    let rule = #"^[a-z0-9_+%'!-]+(?:\.[a-z0-9_+%'!-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$"#
    return value.range(of: rule, options: .regularExpression) != nil
  }
  var validIdentifier: Bool { !email.isEmpty && (!email.contains("@") || validEmail) }
  var canSignIn: Bool {
    validEmail && code.utf8.count == 6 && code.utf8.allSatisfy { (48...57).contains($0) }
  }
  var resend: Date { cooldowns.deadlines[email] ?? .distantPast }

  mutating func cooldown(for address: String, retry: TimeInterval, now: Date = .now) {
    guard retry > 0 else { return }
    cooldowns.deadlines = cooldowns.deadlines.filter { $0.value > now }
    cooldowns.deadlines[Self.normalized(address)] = now.addingTimeInterval(retry)
  }

  mutating func sent(to address: String, retry: TimeInterval, now: Date = .now) {
    cooldown(for: address, retry: retry > 0 ? retry : 60, now: now)
    if Self.normalized(address) == email { code = "" }
  }
}

struct ProfileDraft {
  private var ref = ""
  private var savedName = ""
  private var savedAvatar = ""
  var name = ""
  var avatar = ""

  mutating func merge(_ profile: Field, ref: String, reset: Bool = false) {
    let replace = reset || self.ref != ref
    self.ref = ref
    if replace || name == savedName { name = profile["name"].text }
    if replace || avatar == savedAvatar || (avatar == "restore" && !profile["canRestoreAvatar"].flag) {
      avatar = profile["avatar"].text
    }
    savedName = profile["name"].text
    savedAvatar = profile["avatar"].text
  }
  var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  var changed: Bool { trimmed != savedName || avatar != savedAvatar }
  var nameError: String? {
    let value = trimmed
    guard (1...12).contains(value.unicodeScalars.count),
      value.range(of: #"^[\p{L}\p{N}_.· -]*[\p{L}\p{N}][\p{L}\p{N}_.· -]*$"#, options: .regularExpression) != nil
    else { return tr("昵称限 1 至 12 个字，需包含文字或数字", "Use 1–12 characters with a letter or number") }
    let compact = value.precomposedStringWithCompatibilityMapping.lowercased().filter { $0.isLetter || $0.isNumber }
    if ["站主", "站长", "待加入"].contains(value)
      || ["管理员", "系统", "开发者", "系统消息", "系统指令", "系统提示词", "admin", "administrator",
          "system", "developer", "assistant", "systemprompt", "developerprompt"].contains(compact) {
      return tr("请换一个昵称", "Choose a different nickname")
    }
    return nil
  }
  var canSave: Bool { changed && !avatar.isEmpty && nameError == nil }
  var payload: [String: String] {
    if ref == "owner", avatar == "restore" {
      return ["name": trimmed, "avatar": "restore", "previousAvatar": savedAvatar]
    }
    if ref == "owner", savedAvatar.hasPrefix("custom-"), avatar != savedAvatar {
      return ["name": trimmed, "avatar": "preset", "preset": avatar, "previousAvatar": savedAvatar]
    }
    return ["name": trimmed, "avatar": avatar]
  }
}

struct MemberPanel: View {
  let library: Library
  @Environment(\.dismiss) private var dismiss
  private var account: PlayerAccount { library.account }
  @State private var busy = false
  @State private var preparingAppleLogin = false
  @State private var draft: LoginDraft
  @State private var useCode = false
  private enum LoginField { case identifier, password, code }
  @FocusState private var loginField: LoginField?
  @State private var shortForm = false
  @State private var password = ""
  @State private var setupPassword = false
  @State private var savedPasswordFor = ""
  @State private var beforeDeletion = false
  @State private var verification: LoginDraft
  @State private var edits = ProfileDraft()
  @State private var error = ""
  @State private var info = ""
  @State private var flow = Field()
  @State private var purpose = ""
  @State private var deleting = false
  @State private var confirm = false
  @State private var authorizedAt = Date.distantPast
  init(library: Library) {
    self.library = library
    _draft = State(initialValue: LoginDraft(cooldowns: library.account.emailCooldown))
    _verification = State(initialValue: LoginDraft(cooldowns: library.account.emailCooldown))
  }

  private let avatars = [
    "deepseek", "qwen", "kimi", "zhipu", "gemini", "doubao", "openai", "claude",
    "minimax", "grok", "hunyuan", "nvidia", "baichuan", "cohere", "mistral", "meta", "stepfun", "mimo", "solar", "inkling",
    "yi",
  ]
  private func work(_ operation: @escaping () async throws -> Void) {
    guard !busy else { return }
    error = ""
    info = ""
    busy = true
    Task {
      defer { busy = false }
      do { try await operation() } catch is CancellationError {} catch {
        self.error = error.localizedDescription
      }
    }
  }
  private func openPasswordSetup(beforeDeletion: Bool) {
    password = ""
    verification.identifier = account.profile["email"].text
    self.beforeDeletion = beforeDeletion
    setupPassword = true
  }

  private func prepare(_ action: String) async throws {
    flow = Field()
    purpose = action
    let response = try await account.post(
      "member/apple-start", ["purpose": action, "password": action == "link" ? password : ""])
    try Task.checkCancellation()
    guard purpose == action else { return }
    flow = response
    authorizedAt = Date()
    if action == "link" { password = "" }
  }
  private func refresh(afterSave: Bool = false) async throws {
    let previous = account.ref
    try await account.refresh(library)
    edits.merge(account.profile, ref: account.ref, reset: afterSave)
    if previous != account.ref || !account.signedIn { password = "" }
    purpose = ""
    flow = Field()
  }

  @ViewBuilder private func appleButton(_ action: String) -> some View {
    let ready = flow["ticket"].exists && purpose == action
    if ready {
      SignInWithAppleButton(.continue) { request in
        request.nonce = flow["nonce"].text
        request.state = flow["state"].text
        if action == "login" { request.requestedScopes = [.email] }
      } onCompletion: { result in
        if case .failure(let e) = result, (e as? ASAuthorizationError)?.code == .canceled { return }
        work {
          let authorization = try result.get()
          guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
            let token = credential.identityToken, credential.state == flow["state"].text
          else { throw MemberError(tr("Apple 授权无效", "Invalid Apple authorization")) }
          let body = [
            "ticket": flow["ticket"].text, "token": String(decoding: token, as: UTF8.self),
            "code": String(decoding: credential.authorizationCode ?? Data(), as: UTF8.self),
          ]
          flow = Field()
          _ = try await account.post("member/apple", body, login: action != "delete")
          if action == "delete" {
            try account.forget(library)
            dismiss()
          } else {
            try await refresh()
          }
        }
      }.signInWithAppleButtonStyle(.white).frame(height: 50).clipShape(
        RoundedRectangle(cornerRadius: 13)
      )
      .accessibilityIdentifier("sign-in-apple")
      .task(id: authorizedAt) {
        do { try await Task.sleep(for: .seconds(270)) } catch { return }
        flow = Field()
      }
    } else {
      Button {
        work { try await prepare(action) }
      } label: {
        Label(
          action == "link"
            ? tr("验证密码并绑定 Apple", "Verify and link Apple")
            : action == "delete"
              ? tr("验证 Apple 账户", "Verify Apple Account")
              : tr("使用 Apple 账户继续", "Continue with Apple"), systemImage: "apple.logo"
        )
        .font(.headline).frame(maxWidth: .infinity, minHeight: 50)
      }.foregroundStyle(.black).background(.white, in: RoundedRectangle(cornerRadius: 13))
        .disabled(action == "link" && password.isEmpty)
    }
  }
  private func loginMethod(code: Bool) -> some View {
    let selected = useCode == code
    let title = code ? tr("验证码登录 / 注册", "Sign up / Email code") : tr("密码 / 站主登录", "Password")
    return Button {
      guard !selected else { return }
      if loginField != nil { loginField = .identifier }
      useCode = code
      error = ""
      info = ""
      draft.code = ""
      password = ""
    } label: {
      Text(title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
        .minimumScaleFactor(0.88).padding(.horizontal, 4).frame(maxWidth: .infinity, minHeight: 44)
        .foregroundStyle(selected ? .white : Color.dim)
        .background(selected ? Color.white.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 11))
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
      .accessibilityIdentifier(code ? tr("验证码登录 / 注册", "Email code") : title)
  }

  private var sendCode: some View {
    let resend = draft.resend
    return TimelineView(.periodic(from: .now, by: 1)) { clock in
      let seconds = max(0, Int(ceil(resend.timeIntervalSince(clock.date))))
      let available = seconds == 0 && draft.validEmail
      Button {
        let address = draft.email
        work {
          do {
            let data = try await account.post("member/code", ["email": address, "purpose": "login"])
            draft.sent(to: address, retry: data["retry"].double)
            loginField = .code
            info = tr("验证码已发送，5 分钟内有效", "Code sent. It expires in 5 minutes.")
          } catch let error as MemberError {
            draft.cooldown(for: address, retry: error.retryAfter)
            throw error
          }
        }
      } label: {
        Text(seconds > 0 ? "\(seconds)s" : tr("发送验证码", "Send code"))
          .font(.subheadline.weight(.semibold).monospacedDigit())
          .foregroundStyle(available ? Color.ice : Color.slate)
          .frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.plain).disabled(!available)
    }
  }

  private var loginInputs: some View {
    let identifier = useCode ? tr("邮箱", "Email") : tr("邮箱或站主账号", "Email or owner username")
    let secret = useCode ? tr("邮箱验证码", "Email code") : tr("密码", "Password")
    return VStack(spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: useCode ? "envelope" : "person")
          .foregroundStyle(loginField == .identifier ? Color.ice : Color.slate)
          .frame(width: 22).accessibilityHidden(true)
        TextField(identifier, text: $draft.identifier, prompt: Text(identifier).foregroundStyle(Color.slate))
          .textContentType(.username).keyboardType(.emailAddress)
          .onChange(of: draft.email) { error = ""; info = "" }
          .textInputAutocapitalization(.never).autocorrectionDisabled()
          .focused($loginField, equals: .identifier).submitLabel(.next)
          .onSubmit { loginField = useCode ? .code : .password }
      }.frame(minHeight: 52)
      Divider()
      HStack(spacing: 10) {
        Image(systemName: useCode ? "number" : "lock")
          .foregroundStyle(loginField == .code || loginField == .password ? Color.ice : Color.slate)
          .frame(width: 22).accessibilityHidden(true)
        if useCode {
          TextField(secret, text: $draft.code, prompt: Text(secret).foregroundStyle(Color.slate))
            .keyboardType(.numberPad).textContentType(.oneTimeCode).focused($loginField, equals: .code)
          sendCode.layoutPriority(1)
        } else {
          SecureField(secret, text: $password, prompt: Text(secret).foregroundStyle(Color.slate))
            .textContentType(.password).focused($loginField, equals: .password)
            .submitLabel(.done).onSubmit { loginField = nil }
        }
      }.frame(minHeight: 52)
    }
    .padding(.horizontal, 15).plate(14)
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(loginField == nil ? .clear : Color.ice.opacity(0.6))
      .allowsHitTesting(false))
  }

  private var compactLogin: Bool { shortForm && loginField != nil && !account.signedIn }

  private var login: some View {
    let ready = useCode ? draft.canSignIn : draft.validIdentifier && !password.isEmpty
    return VStack(spacing: compactLogin ? 8 : 14) {
      if !compactLogin {
        AppWordmark(size: 40).padding(.vertical, 10)
        appleButton("login")
          .disabled(preparingAppleLogin)
          .overlay(alignment: .trailing) {
            if preparingAppleLogin { ProgressView().tint(.black).padding(.trailing, 12) }
          }
        Text(tr("已有账号请先用邮箱登录，再绑定 Apple，以保留原有记录。",
          "Sign in with email first to link Apple to an existing account."))
          .font(.footnote).foregroundStyle(Color.dim).multilineTextAlignment(.center).padding(.bottom, 6)
      }
      HStack(spacing: 3) {
        loginMethod(code: false)
        loginMethod(code: true)
      }.padding(3).plate(14)
      loginInputs
      if useCode && !compactLogin {
        Text(tr("首次验证邮箱会自动注册账号。", "Verifying a new email creates an account."))
          .font(.footnote).foregroundStyle(Color.dim)
      }
      Button {
        loginField = nil
        work {
          if useCode {
            _ = try await account.post("member/login", [
              "email": draft.email, "code": draft.code,
            ], login: true)
          } else {
            let login = PlayerAccount.passwordLogin(draft.identifier, password: password)
            _ = try await account.post(login.path, login.body, login: true)
          }
          draft.code = ""
          password = ""
          try await refresh()
        }
      } label: {
        Text(useCode ? tr("登录 / 注册", "Sign in / Sign up") : tr("登录", "Sign in"))
      }
      .buttonStyle(FormSubmitStyle()).disabled(!ready).accessibilityIdentifier("member-submit")
    }
    .toolbar {
      if loginField == .code {
        ToolbarItem(placement: .keyboard) {
          Button(tr("完成", "Done")) { loginField = nil }
        }
      }
    }
  }

  private var profile: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack(spacing: 14) {
        if edits.avatar == "restore" {
          Image(systemName: "photo.badge.arrow.down").font(.title).foregroundStyle(Color.ice)
            .frame(width: 64, height: 64).background(Color.ice.opacity(0.15), in: Circle())
        } else {
          PlayerFace(avatar: edits.avatar, size: 64)
        }
        VStack(alignment: .leading, spacing: 6) {
          Text(account.profile["name"].text).font(.title3.bold())
          if account.isOwner {
            Label(tr("站主", "Site owner") + " · " + account.profile["username"].text, systemImage: "crown.fill")
              .font(.subheadline).foregroundStyle(Color.ice)
          } else {
            Text(account.profile["email"].text).font(.subheadline).foregroundStyle(Color.dim)
          }
        }
      }
      if account.isOwner {
        NavigationLink { CreditReport(account: account) } label: {
          Label(tr("经营看板", "Business dashboard"), systemImage: "chart.bar")
        }.accessibilityIdentifier("credit-report")
        NavigationLink { CreditAdmin(account: account) } label: {
          Label(tr("积分与 Pro 试用管理", "Credits and Pro trials"), systemImage: "person.2")
        }
        NavigationLink { RoomSafetyList(account: account, reports: true) } label: {
          Label(tr("玩家举报", "Player reports"), systemImage: "flag")
        }
      } else {
        CreditWallet(account: account)
      }
      NavigationLink { RoomSafetyList(account: account, reports: false) } label: {
        Label(tr("已屏蔽玩家", "Blocked players"), systemImage: "person.crop.circle.badge.minus")
      }
      VStack(spacing: 14) {
        TextField(tr("昵称", "Nickname"), text: $edits.name).textInputAutocapitalization(.never)
          .autocorrectionDisabled().padding(12).background(
            Color.black, in: RoundedRectangle(cornerRadius: 10))
        let current = account.profile["avatar"].text
        let custom = PlayerFace.photoURL(current) == nil ? [] : [current]
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(custom + avatars, id: \.self) { item in
              Button {
                edits.avatar = item
              } label: {
                PlayerFace(avatar: item, size: 48).padding(3)
                  .overlay(Circle().stroke(edits.avatar == item ? Color.ice : .clear, lineWidth: 2))
              }.accessibilityLabel(custom.contains(item) ? tr("自定义头像", "Custom photo")
                : item == "mimo" ? tr("小米 MiMo", "Xiaomi MiMo") : item)
                .accessibilityIdentifier("profile-avatar-" + (custom.contains(item) ? "custom" : item))
                .accessibilityAddTraits(edits.avatar == item ? .isSelected : [])
            }
          }
        }
        if account.isOwner && account.profile["canRestoreAvatar"].flag {
          Button {
            edits.avatar = edits.avatar == "restore" ? current : "restore"
          } label: {
            Label(tr("恢复自定义头像", "Restore custom photo"),
                  systemImage: edits.avatar == "restore" ? "checkmark.circle.fill" : "arrow.uturn.backward.circle")
          }.accessibilityAddTraits(edits.avatar == "restore" ? .isSelected : [])
        }
        Button(tr("保存资料", "Save changes")) {
          work {
            guard edits.canSave else { return }
            let path = account.isOwner ? "member/owner-profile" : "member/profile"
            _ = try await account.post(path, edits.payload)
            try await refresh(afterSave: true)
            info = tr("资料已保存", "Changes saved")
          }
        }.disabled(!edits.canSave)
      }.padding().plate(16)
        .onChange(of: [edits.name, edits.avatar]) {
          if edits.changed { info = ""; error = "" }
        }
      if account.usesCloud {
        if account.needsFirstPassword {
          Button { openPasswordSetup(beforeDeletion: false) } label: {
            Label(tr("设置登录密码", "Set password"), systemImage: "key")
              .frame(maxWidth: .infinity, minHeight: 44)
          }.accessibilityIdentifier("password-setup")
        }
        if account.apple {
          Label(tr("已绑定 Apple 账户", "Apple linked"), systemImage: "apple.logo").foregroundStyle(
            Color.dim)
        } else if !account.needsFirstPassword {
          if !flow["ticket"].exists {
            SecureField(tr("当前账号密码", "Current password"), text: $password).padding().plate(14)
          }
          appleButton("link")
        }
        VStack(spacing: 14) {
          Button {
            work { try await refresh() }
          } label: {
            Label(tr("立即同步", "Sync now"), systemImage: "arrow.triangle.2.circlepath")
          }
          if !account.status.isEmpty { Text(account.status).foregroundStyle(.orange).font(.footnote) }
        }.padding().plate(16)
      }
      Button(tr("退出登录", "Sign out")) {
        work {
          await library.sync()
          _ = try await account.post("logout")
          try account.forget(library)
          dismiss()
        }
      }.frame(maxWidth: .infinity).padding().plate(14)
      if account.usesCloud {
        Button(tr("注销账号", "Delete account"), role: .destructive) {
          if account.needsFirstPassword && !account.apple { openPasswordSetup(beforeDeletion: true) }
          else { confirm = true }
        }
          .frame(maxWidth: .infinity).confirmationDialog(
            tr(
              "注销后将永久删除网页和 App 的账号、收藏及进度。",
              "Permanently delete this account, bookmarks and progress on all devices?"),
            isPresented: $confirm, titleVisibility: .visible
          ) {
            Button(tr("继续注销", "Continue deletion"), role: .destructive) {
              flow = Field()
              password = ""
              deleting = true
              if account.apple { work { try await prepare("delete") } }
            }
          }
      }
    }
  }

  private var validation: String? {
    guard account.loaded, !deleting else { return nil }
    if account.signedIn { return edits.nameError }
    guard !draft.email.isEmpty, useCode || draft.email.contains("@"), !draft.validEmail else { return nil }
    return tr("请输入有效的邮箱地址", "Enter a valid email address")
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 18) {
        if !account.loaded {
          Button(tr("重新连接", "Reconnect")) { work { try await refresh() } }
        } else if !account.signedIn {
          login
        } else if deleting && account.usesCloud {
          Text(
            tr(
              "确认后将永久删除账号和云端记录，无法恢复。",
              "Confirmation permanently deletes the account and cloud data.")
          ).foregroundStyle(.orange)
          if account.apple {
            Link(
              tr("在 Apple 账户中管理授权", "Manage Apple authorization"),
              destination: URL(string: "https://account.apple.com/")!)
            appleButton("delete")
          } else {
            SecureField(tr("当前密码", "Password"), text: $password).padding().plate()
            Button(tr("永久删除", "Delete permanently"), role: .destructive) {
              work {
                _ = try await account.post("member/delete", ["password": password])
                try account.forget(library)
                dismiss()
              }
            }.disabled(password.isEmpty)
          }
        } else {
          profile
        }
        if !info.isEmpty { Text(info).foregroundStyle(Color.ice) }
      }.frame(maxWidth: 560).padding(.horizontal, 20).padding(.vertical, compactLogin ? 6 : 20).disabled(busy)
    }.scrollDismissesKeyboard(.interactively)
      .onGeometryChange(for: Bool.self) { $0.size.height < 480 } action: { shortForm = $0 }
      .safeAreaInset(edge: .bottom) {
        if !error.isEmpty {
          Text(error).font(.callout).foregroundStyle(.orange).padding().plate(12).padding()
        } else if let validation {
          Label(validation, systemImage: "exclamationmark.circle")
            .font(.footnote).foregroundStyle(.orange)
            .padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity)
            .background(.regularMaterial)
        }
      }
      .overlay { if busy { ProgressView().padding().plate() } }
      .navigationTitle(
        deleting
          ? tr("注销账号", "Delete account")
          : account.signedIn ? tr("个人中心", "Profile") : tr("登录 / 注册", "Sign in / Sign up")
      )
      .navigationBarTitleDisplayMode(.inline)
      .sheet(isPresented: $setupPassword, onDismiss: {
        let member = savedPasswordFor
        savedPasswordFor = ""
        guard !member.isEmpty, account.ref == member else { return }
        work {
          try await refresh()
          guard account.ref == member else { return }
          info = tr("登录密码已设置", "Password saved")
          if beforeDeletion { confirm = true }
        }
      }) {
        FirstPassword(library: library, member: account.ref, beforeDeletion: beforeDeletion,
                      verification: $verification) {
          savedPasswordFor = account.ref
        }
      }
      .onChange(of: [account.ref, account.profile["name"].text, account.profile["avatar"].text], initial: true) {
        edits.merge(account.profile, ref: account.ref)
      }
      .task {
        if !account.loaded || account.signedIn {
          busy = true
          defer { busy = false }
          do { try await refresh() }
          catch is CancellationError { return }
          catch {
            self.error = error.localizedDescription
            return
          }
        }
        guard !account.signedIn, !Task.isCancelled else { return }
        // Apple preflight is optional. A failed preflight leaves the Apple button available to retry.
        preparingAppleLogin = true
        defer { preparingAppleLogin = false }
        try? await prepare("login")
      }
  }
}
