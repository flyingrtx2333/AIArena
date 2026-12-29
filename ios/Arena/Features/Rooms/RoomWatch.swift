import SwiftUI

// The spectator endpoint has no participant state or action tickets.
struct PublicRoomTable {
  struct Event {
    let who: String
    let text: String
  }
  let title: String
  let label: String
  let players: [String]
  let events: [Event]

  init?(_ field: Field) {
    guard !field["waiting"].flag, !field["title"].text.isEmpty, !field["state"].exists,
          field["players"].exists, field["events"].exists else { return nil }
    title = field["title"].text
    label = field["label"].text
    players = field["players"].strings
    events = field["events"].rows.reversed().compactMap {
      guard !$0["secret"].flag, !$0["text"].text.isEmpty else { return nil }
      return Event(who: $0["who"].text, text: $0["text"].text)
    }
  }
}

struct RoomWatch: View {
  typealias Request = @MainActor ([String: Any]) async throws -> Field
  let request: Request
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var name: String
  @State private var pass = ""
  @State private var table: PublicRoomTable?
  @State private var applying = false
  @State private var failure = ""
  @State private var closed = false
  @FocusState private var focused: Bool
  @FocusState private var editingName: Bool

  init(name: String, request: @escaping Request) {
    _name = State(initialValue: name)
    self.request = request
  }

  private var nickname: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var valid: Bool { RoomCodeRequest.valid(code) && (1...12).contains(nickname.unicodeScalars.count) }

  private func leave(_ token: String) {
    guard !token.isEmpty else { return }
    Task { _ = try? await request(["action": "watch", "pass": token, "leave": true]) }
  }

  private func apply() async {
    guard !closed, !applying, pass.isEmpty, valid else { return }
    applying = true
    failure = ""
    focused = false
    editingName = false
    defer { applying = false }
    do {
      let result = try await request(["action": "watch_apply", "code": code, "name": nickname])
      let token = result["pass"].text
      guard !token.isEmpty else { throw ArenaError.invalid }
      if closed { leave(token) } else { pass = token }
    } catch { failure = error.localizedDescription }
  }

  private func watch(_ token: String) async {
    guard phase == .active, !token.isEmpty else { return }
    while !Task.isCancelled && token == pass {
      do {
        let result = try await request(["action": "watch", "pass": token])
        guard !Task.isCancelled, pass == token else { return }
        table = PublicRoomTable(result)
        failure = ""
        if !result["waiting"].flag && table == nil { throw ArenaError.invalid }
      } catch {
        guard !Task.isCancelled, pass == token else { return }
        table = nil
        if let status = (error as? MemberError)?.statusCode, [401, 403, 404].contains(status) {
          failure = tr("观战未获准或已结束", "Viewing declined or ended")
          pass = ""
          return
        }
        failure = tr("正在重新连接", "Reconnecting…")
      }
      do { try await Task.sleep(for: .seconds(3)) } catch { return }
    }
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if !failure.isEmpty { Text(failure).foregroundStyle(.orange).font(.subheadline) }
          if pass.isEmpty {
            RoomCodeField(code: $code, focus: $focused, identifier: "watch-code")
              .onChange(of: code) { _, value in code = value.trimmingCharacters(in: .whitespacesAndNewlines) }
            let hint = tr("观战昵称", "Spectator name")
            HStack(spacing: 10) {
              Image(systemName: "person").foregroundStyle(editingName ? Color.ice : Color.slate)
                .accessibilityHidden(true)
              TextField(hint, text: $name, prompt: Text(hint).foregroundStyle(Color.slate))
                .focused($editingName).submitLabel(.done).accessibilityIdentifier("watch-name")
            }
            .padding(.horizontal, 15).frame(minHeight: 54)
            .background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(editingName ? Color.ice : .white.opacity(0.14))
              .allowsHitTesting(false))
            if !code.isEmpty && !RoomCodeRequest.valid(code) && (!focused || code.utf8.count >= 6) {
              Text(tr("房间号须为六位数字", "Enter exactly six digits")).font(.footnote).foregroundStyle(.orange)
            } else if nickname.unicodeScalars.count > 12 {
              Text(tr("昵称最多 12 个字", "Maximum 12 characters")).font(.footnote).foregroundStyle(.orange)
            }
            Button { Task { await apply() } } label: {
              Text(tr("申请观战", "Request to watch"))
            }.buttonStyle(FormSubmitStyle()).disabled(!valid).accessibilityIdentifier("watch-submit")
          } else if let table {
            Text(gameText(table.title)).font(.title2.bold())
            Text(gameText(table.label)).foregroundStyle(Color.sand).font(.headline)
            Text(table.players.joined(separator: " · ")).foregroundStyle(Color.dim).font(.subheadline)
            ForEach(table.events.indices, id: \.self) { i in
              let event = table.events[i]
              Divider()
              VStack(alignment: .leading, spacing: 4) {
                if !event.who.isEmpty { Text(event.who).font(.subheadline.bold()).foregroundStyle(Color.ice) }
                Text(gameText(event.text)).font(.subheadline)
              }
            }
          } else if failure.isEmpty {
            Label(tr("等待房主批准", "Waiting for approval"), systemImage: "clock").foregroundStyle(Color.sand)
          }
        }.padding(16).frame(maxWidth: 560).frame(maxWidth: .infinity, alignment: .leading)
          .disabled(applying)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Color(rgb: 0x101116).ignoresSafeArea())
      .navigationTitle(pass.isEmpty ? tr("观战", "Watch") : tr("观战", "Watch") + " · " + code)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .keyboard) {
          Button(tr("完成", "Done")) { focused = false; editingName = false }
        }
        ToolbarItem(placement: .cancellationAction) {
          Button(pass.isEmpty ? tr("关闭", "Close") : tr("退出观战", "Leave")) { dismiss() }
        }
      }
      .task(id: phase == .active ? pass : "") { await watch(pass) }
      .onDisappear {
        closed = true
        leave(pass)
        pass = ""
        table = nil
      }
    }.preferredColorScheme(.dark).tint(.ice)
      .presentationDetents(pass.isEmpty ? [.medium, .large] : [.large])
  }
}
