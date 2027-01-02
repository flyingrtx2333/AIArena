import SwiftUI

struct FirstPasswordDraft {
  var value = ""
  var confirmation = ""
  var lengthOK: Bool { (15...128).contains(value.unicodeScalars.count) }
  var matches: Bool { value.utf8.elementsEqual(confirmation.utf8) }

  func submission(_ verification: LoginDraft) -> [String: String]? {
    guard verification.canSignIn, lengthOK, matches else { return nil }
    return ["code": verification.code, "new_password": value]
  }
}

struct FirstPassword: View {
  let library: Library
  let member: String
  let beforeDeletion: Bool
  @Binding var verification: LoginDraft
  let saved: () -> Void
  @State private var draft = FirstPasswordDraft()
  @State private var working = false
  @State private var error = ""
  @State private var sent = false
  @Environment(\.dismiss) private var dismiss
  private enum Input { case code, password, confirmation }
  @FocusState private var focus: Input?

  private var account: PlayerAccount { library.account }
  private var current: Bool {
    account.ref == member && account.needsFirstPassword && account.profile["email"].text == verification.email
  }

  private func submit(sendCode: Bool) {
    guard !working, current else { return }
    let email = verification.email
    focus = nil
    working = true
    error = ""
    Task {
      defer { working = false }
      guard current else { return }
      do {
        if sendCode {
          let data = try await account.post("member/code", ["purpose": "password", "email": email])
          guard current else { return }
          verification.sent(to: email, retry: data["retry"].double)
          sent = true
          focus = .code
        } else if let body = draft.submission(verification) {
          // The server replaces all existing sessions, including this one.
          _ = try await account.post("member/password", body, login: true)
          draft = FirstPasswordDraft()
          verification.code = ""
          guard member == account.ref else { return }
          saved()
          dismiss()
        }
      } catch {
        guard current else { return }
        if sendCode, let failure = error as? MemberError {
          verification.cooldown(for: email, retry: failure.retryAfter)
        }
        self.error = error.localizedDescription
      }
    }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Label(verification.email, systemImage: "envelope").font(.subheadline).foregroundStyle(Color.dim)
          HStack {
            TextField(tr("6 位验证码", "6-digit code"), text: $verification.code)
              .textContentType(.oneTimeCode).keyboardType(.numberPad).focused($focus, equals: .code)
              .accessibilityIdentifier("password-code")
            TimelineView(.periodic(from: .now, by: 1)) { clock in
              let left = max(0, Int(ceil(verification.resend.timeIntervalSince(clock.date))))
              Button(left > 0 ? "\(left)s" : tr("发送验证码", "Send code")) { submit(sendCode: true) }
                .font(.subheadline.bold().monospacedDigit()).buttonStyle(.borderless)
                .disabled(left > 0 || !current).accessibilityIdentifier("password-send")
            }
          }
        } header: {
          if beforeDeletion {
            Text(tr("注销前需先设置登录密码", "Set a password before deleting your account"))
          }
        } footer: {
          if !verification.code.isEmpty && !verification.canSignIn {
            Text(tr("请输入 6 位数字", "Enter six digits")).foregroundStyle(.orange)
          } else if sent {
            Text(tr("验证码已发送", "Code sent"))
          } else {
            Text(tr("设置密码需要新的邮箱验证码。", "Request a new email code to set your password."))
          }
        }
        Section {
          SecureField(tr("新密码", "New password"), text: $draft.value)
            .textContentType(.newPassword).focused($focus, equals: .password)
            .submitLabel(.next).onSubmit { focus = .confirmation }
            .accessibilityIdentifier("password-new")
          SecureField(tr("确认新密码", "Confirm password"), text: $draft.confirmation)
            .textContentType(.newPassword).focused($focus, equals: .confirmation)
            .accessibilityIdentifier("password-confirm")
        } footer: {
          if !draft.confirmation.isEmpty && !draft.matches {
            Text(tr("两次输入的密码不一致", "Passwords do not match")).foregroundStyle(.orange)
          } else {
            Text(tr("15 至 128 个字符", "15–128 characters"))
          }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.orange) }
        Section {
          Button { submit(sendCode: false) } label: {
            if working { ProgressView() }
            else { Text(tr("保存密码", "Save password")).fontWeight(.semibold).frame(maxWidth: .infinity) }
          }.disabled(!current || draft.submission(verification) == nil)
            .accessibilityIdentifier("password-save")
        } footer: {
          Text(tr("保存后，其他设备需要重新登录。", "Other devices will need to sign in again."))
        }
      }
      .arenaForm()
      .disabled(working)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(tr("设置登录密码", "Set password")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("取消", "Cancel")) { dismiss() }.disabled(working)
        }
        ToolbarItem(placement: .keyboard) {
          Button(tr("完成", "Done")) { focus = nil }
        }
      }
    }
    .interactiveDismissDisabled(working)
    .onChange(of: account.ref) { dismiss() }
    .onDisappear { verification.code = "" }
    .preferredColorScheme(.dark)
  }
}
