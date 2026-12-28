import AuthenticationServices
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
  var body: some View {
    Group {
      if let url = Self.photoURL(avatar) {
        AsyncImage(url: url) { phase in
          if let image = phase.image {
            image.resizable().scaledToFill()
          } else {
            Image(systemName: "person.fill").foregroundStyle(Color.dim)
          }
        }.frame(width: size, height: size).clipped().offset(y: -size * 0.32)
      } else if avatar == "yi" {
        Artwork(name: "mark-yi", ext: "png").padding(12).offset(y: -size * 0.32)
      } else {
        Portrait(model: avatar, pose: 0)
      }
    }
    .frame(width: size * 1.1, height: size * 1.65)
    .offset(y: size * 0.32)
    .frame(width: size, height: size)
    .background(Color.ice.opacity(0.15))
    .clipShape(Circle()).overlay(Circle().stroke(Color.ice.opacity(0.45)))
  }
}

struct MemberCard: View {
  let account: PlayerAccount
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 14) {
        if account.signedIn {
          PlayerFace(avatar: account.profile["avatar"].text)
        } else {
          Image(systemName: "person.crop.circle").font(.system(size: 40)).foregroundStyle(Color.ice)
        }
        VStack(alignment: .leading, spacing: 5) {
          Text(account.signedIn ? account.profile["name"].text : tr("登录 / 注册", "Sign in / Join"))
            .font(.headline)
          if !account.status.isEmpty {
            Text(account.status).foregroundStyle(.orange).font(.caption).lineLimit(2)
          } else if account.signedIn {
            Label(
              account.syncing ? tr("同步中", "Syncing") : tr("已同步", "Synced"),
              systemImage: account.syncing ? "arrow.triangle.2.circlepath" : "checkmark.icloud"
            )
            .font(.subheadline).foregroundStyle(Color.ice)
          } else {
            Text(tr("Apple 账户 · 邮箱", "Apple Account · Email")).font(.subheadline).foregroundStyle(
              Color.dim)
          }
        }
        Spacer()
        Image(systemName: "chevron.right").foregroundStyle(Color.dim)
      }.padding().plate()
    }.buttonStyle(.plain).accessibilityIdentifier("member-card")
  }
}

struct MemberPanel: View {
  let library: Library
  @Environment(\.dismiss) private var dismiss
  private var account: PlayerAccount { library.account }
  @State private var busy = false
  @State private var email = ""
  @State private var password = ""
  @State private var name = ""
  @State private var avatar = ""
  @State private var code = ""
  @State private var expires = Date.distantPast
  @State private var error = ""
  @State private var info = ""
  @State private var flow = Field()
  @State private var purpose = ""
  @State private var deleting = false
  @State private var confirm = false
  @State private var authorizedAt = Date.distantPast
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
  private func prepare(_ action: String) async throws {
    flow = Field()
    purpose = action
    let response = try await account.post(
      "member/apple-start", ["purpose": action, "password": action == "link" ? password : ""])
    guard purpose == action else { return }
    flow = response
    authorizedAt = Date()
    if action == "link" { password = "" }
  }
  private func refresh() async throws {
    try await account.refresh(library)
    name = account.profile["name"].text
    avatar = account.profile["avatar"].text
    password = ""
    purpose = ""
    flow = Field()
    code = ""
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
  private var login: some View {
    VStack(spacing: 18) {
      Artwork(name: "wordmark", ext: "png").frame(width: 174, height: 44).padding(.vertical, 16)
      appleButton("login")
      HStack {
        Rectangle().frame(height: 1)
        Text(tr("已有网页账号", "Existing web account")).fixedSize()
        Rectangle().frame(height: 1)
      }
      .foregroundStyle(Color.dim).font(.footnote)
      VStack(spacing: 0) {
        TextField(tr("邮箱", "Email"), text: $email).textContentType(.username).keyboardType(
          .emailAddress
        )
        .textInputAutocapitalization(.never).autocorrectionDisabled().padding()
        Divider()
        SecureField(tr("密码", "Password"), text: $password).textContentType(.password).padding()
      }.plate(14)
      Button {
        work {
          _ = try await account.post(
            "member/login",
            [
              "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
              "password": password,
            ], login: true)
          try await refresh()
        }
      } label: {
        Text(tr("登录", "Sign in")).frame(maxWidth: .infinity, minHeight: 36)
      }
      .buttonStyle(.borderedProminent).disabled(email.isEmpty || password.isEmpty)
      Text(
        tr(
          "已有账号请先用邮箱登录，再绑定 Apple，以保留原有记录。",
          "Sign in with email first to link Apple to an existing account.")
      )
      .font(.footnote).foregroundStyle(Color.dim)
    }
  }
  private var profile: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack(spacing: 14) {
        PlayerFace(avatar: avatar, size: 64)
        VStack(alignment: .leading, spacing: 6) {
          Text(account.profile["name"].text).font(.title3.bold())
          Text(account.profile["email"].text).font(.subheadline).foregroundStyle(Color.dim)
        }
      }
      VStack(spacing: 14) {
        TextField(tr("昵称", "Nickname"), text: $name).textInputAutocapitalization(.never)
          .autocorrectionDisabled().padding(12).background(
            Color.black, in: RoundedRectangle(cornerRadius: 10))
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(avatars, id: \.self) { item in
              Button {
                avatar = item
              } label: {
                PlayerFace(avatar: item, size: 48).padding(3)
                  .overlay(Circle().stroke(avatar == item ? Color.ice : .clear, lineWidth: 2))
              }.accessibilityLabel(item == "mimo" ? tr("小米 MiMo", "Xiaomi MiMo") : item)
                .accessibilityIdentifier("profile-avatar-" + item)
                .accessibilityAddTraits(avatar == item ? .isSelected : [])
            }
          }
        }
        Button(tr("保存资料", "Save changes")) {
          work {
            _ = try await account.post("member/profile", ["name": name, "avatar": avatar])
            try await refresh()
            info = tr("资料已保存", "Changes saved")
          }
        }.disabled(
          name.isEmpty
            || (name == account.profile["name"].text && avatar == account.profile["avatar"].text))
      }.padding().plate(16)
      if account.apple {
        Label(tr("已绑定 Apple 账户", "Apple linked"), systemImage: "apple.logo").foregroundStyle(
          Color.dim)
      } else {
        if !flow["ticket"].exists {
          SecureField(tr("当前账号密码", "Current password"), text: $password).padding().plate(14)
        }
        appleButton("link")
      }
      VStack(spacing: 14) {
        Button {
          work {
            let result = try await account.post("member/pass-create")
            code = result["pass"].text
            expires = Date().addingTimeInterval(120)
          }
        } label: {
          Label(tr("获取网页登录码", "Get web sign-in code"), systemImage: "desktopcomputer").frame(
            maxWidth: .infinity)
        }
        if !code.isEmpty {
          Text(code).mono(22).textSelection(.enabled)
          Text(
            tr(
              "2 分钟内有效，仅在 arena.flyingrtx.com 登录时输入，切勿转发。",
              "Use within 2 minutes at arena.flyingrtx.com only. Never share this code.")
          )
          .font(.footnote).foregroundStyle(.orange)
          .task(id: code) {
            do { try await Task.sleep(for: .seconds(max(0, expires.timeIntervalSinceNow))) } catch {
              return
            }
            code = ""
          }
        }
        Divider()
        Button {
          work { try await refresh() }
        } label: {
          Label(tr("立即同步", "Sync now"), systemImage: "arrow.triangle.2.circlepath")
        }
        if !account.status.isEmpty { Text(account.status).foregroundStyle(.orange).font(.footnote) }
      }.padding().plate(16)
      Button(tr("退出登录", "Sign out")) {
        work {
          await library.sync()
          _ = try await account.post("logout")
          try account.forget(library)
          dismiss()
        }
      }.frame(maxWidth: .infinity).padding().plate(14)
      Button(tr("注销账号", "Delete account"), role: .destructive) { confirm = true }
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

  var body: some View {
    ScrollView {
      VStack(spacing: 18) {
        if !account.loaded {
          Button(tr("重新连接", "Reconnect")) { work { try await refresh() } }
        } else if !account.signedIn {
          login
        } else if deleting {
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
      }.frame(maxWidth: 560).padding(20).disabled(busy)
    }.scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom) {
        if !error.isEmpty {
          Text(error).font(.callout).foregroundStyle(.orange).padding().plate(12).padding()
        }
      }
      .overlay { if busy { ProgressView().padding().plate() } }
      .navigationTitle(
        deleting
          ? tr("注销账号", "Delete account")
          : account.signedIn ? tr("个人中心", "Profile") : tr("登录 / 注册", "Sign in / Join")
      )
      .navigationBarTitleDisplayMode(.inline)
      .task {
        work {
          try await refresh()
          if !account.signedIn { try await prepare("login") }
        }
      }
  }
}
