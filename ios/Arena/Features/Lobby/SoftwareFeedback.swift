import SwiftUI

struct SoftwareFeedback: View {
  let account: PlayerAccount
  @Environment(\.dismiss) private var dismiss
  @State private var category = "bug"
  @State private var note = ""
  @State private var sending = false
  @State private var sent = false
  @State private var problem = ""

  private var message: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var count: Int { message.unicodeScalars.count }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Picker(tr("类型", "Category"), selection: $category) {
            Text(tr("功能异常", "Bug")).tag("bug")
            Text(tr("改进建议", "Suggestion")).tag("suggestion")
            Text(tr("其他", "Other")).tag("other")
          }
          TextField(tr("描述遇到的问题或建议", "Describe your issue or idea"), text: $note, axis: .vertical)
            .lineLimit(6...14).accessibilityIdentifier("feedback-note")
          Text("\(count) / 1000").font(.caption.monospacedDigit())
            .foregroundStyle(count > 1000 ? Color.orange : .secondary)
            .frame(maxWidth: .infinity, alignment: .trailing)
        } footer: {
          Text(tr("仅站长可见。请勿填写密码、验证码或个人敏感信息。",
                  "Only the site owner can read this. Leave out passwords, codes and sensitive information."))
        }
        if !problem.isEmpty { Text(problem).foregroundStyle(.orange) }
      }
      .disabled(sending)
      .navigationTitle(tr("软件反馈", "App feedback")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("取消", "Cancel")) { dismiss() }.disabled(sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button { Task { await submit() } } label: {
            if sending { ProgressView() } else { Text(tr("提交", "Submit")) }
          }.disabled(sending || message.isEmpty || count > 1000)
            .accessibilityIdentifier("feedback-submit")
        }
      }
      .interactiveDismissDisabled(sending)
      .alert(tr("反馈已提交", "Feedback sent"), isPresented: $sent) {
        Button(tr("完成", "Done")) { dismiss() }
      }
    }
  }

  private func submit() async {
    guard !sending else { return }
    sending = true
    problem = ""
    defer { sending = false }
    let info = Bundle.main.infoDictionary
    let version = info?["CFBundleShortVersionString"] as? String ?? ""
    let build = info?["CFBundleVersion"] as? String ?? ""
    do {
      let result = try await account.post("rooms", [
        "action": "submit_feedback", "category": category, "note": message,
        "platform": "ios", "version": "\(version) (\(build))",
      ])
      guard result["submitted"].flag else { throw ArenaError.invalid }
      sent = true
    } catch let error as MemberError {
      problem = error.message
    } catch {
      problem = tr("提交失败，请重试", "Couldn't send feedback. Try again.")
    }
  }
}
