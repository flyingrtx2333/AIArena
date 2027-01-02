import SwiftUI

enum FormationMode: String, Identifiable {
  case save, load
  var id: String { rawValue }
  var title: String { self == .save ? tr("保存阵型", "Save formation") : tr("载入阵型", "Load formation") }
}

enum FlagFormations {
  static let key = "junqi-formations"
  static let path = "games/junqi/formations"

  static func local(_ defaults: UserDefaults = .standard) -> [String: [String]] {
    if let records = defaults.dictionary(forKey: key) as? [String: [String]] { return records }
    guard let old = defaults.string(forKey: "junqi-formation") else { return [:] }
    let pieces = old.components(separatedBy: ",")
    guard pieces.count == 25 else { return [:] }
    let records = [tr("原有阵型", "Previous formation"): pieces]
    defaults.set(records, forKey: key)
    return records
  }

  static func valid(_ pieces: [String], army: [String]) -> Bool {
    pieces.count == 25 && pieces.sorted() == army.sorted()
      && zip(pieces, FlagMap.slots).allSatisfy { FlagMap.valid($0, $1) }
  }
}

struct FlagFormationSheet: View {
  let mode: FormationMode
  let account: PlayerAccount
  let pieces: [String]
  let apply: ([String]) -> Void

  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var local = FlagFormations.local()
  @State private var deviceOnly = false
  @State private var ref = ""
  @State private var revisions: [String: String] = [:]
  @State private var busy = false
  @State private var problem = ""
  @State private var confirmation: Change?
  private enum Change: Identifiable {
    case overwrite(String), delete(String)
    var id: String { switch self { case .overwrite(let n), .delete(let n): n } }
  }
  private var cloud: Bool { account.signedIn && !deviceOnly }
  private var names: [String] {
    (cloud ? Array(revisions.keys) : Array(local.keys)).sorted { $0.localizedStandardCompare($1) == .orderedAscending }
  }
  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var ready: Bool { !busy && (!cloud || !ref.isEmpty) }

  var body: some View {
    NavigationStack {
      List {
        if account.signedIn {
          Picker(tr("存储位置", "Location"), selection: $deviceOnly) {
            Text(tr("我的账号", "My account")).tag(false)
            Text(tr("本机", "On device")).tag(true)
          }.pickerStyle(.segmented).disabled(busy)
        }
        if mode == .save {
          Section {
            HStack {
              TextField(tr("阵型名称", "Formation name"), text: $name)
                .accessibilityIdentifier("formation-name")
                .submitLabel(.done)
              Button(tr("保存", "Save")) {
                if names.contains(trimmed) { confirmation = .overwrite(trimmed) }
                else { perform("save", trimmed) }
              }
              .buttonStyle(.borderedProminent)
              .disabled(!ready || trimmed.isEmpty || trimmed.unicodeScalars.count > 24)
              .accessibilityIdentifier("formation-confirm")
            }
          } footer: {
            if trimmed.unicodeScalars.count > 24 { Text(tr("名称最多 24 个字符", "Use up to 24 characters.")) }
          }
        }
        if busy { ProgressView().frame(maxWidth: .infinity) }
        if !problem.isEmpty {
          Section {
            Text(problem).foregroundStyle(.orange)
            if cloud { Button(tr("刷新列表", "Refresh")) { Task { await refresh() } } }
          }.disabled(busy)
        }
        if ready {
          Section(tr("已保存", "Saved")) {
            if names.isEmpty {
              Text(tr("暂无保存的阵型", "No saved formations")).foregroundStyle(.secondary)
            }
            ForEach(names, id: \.self) { item in
              Button {
                if mode == .save { confirmation = .overwrite(item) }
                else { perform("load", item) }
              } label: {
                HStack {
                  Label(item, systemImage: "square.grid.3x3")
                  Spacer()
                  Image(systemName: mode == .save ? "square.and.arrow.down" : "arrow.right.circle")
                    .foregroundStyle(.secondary)
                }.contentShape(Rectangle())
              }
              .foregroundStyle(.primary)
              .swipeActions(allowsFullSwipe: false) {
                Button(role: .destructive) { confirmation = .delete(item) } label: {
                  Label(tr("删除", "Delete"), systemImage: "trash")
                }
              }
            }
          }
        }
      }
      .arenaForm()
      .navigationTitle(mode.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("取消", "Cancel")) { dismiss() }.disabled(busy && !ref.isEmpty)
        }
      }
      .alert(item: $confirmation) { change in
        let deleting = if case .delete = change { true } else { false }
        let title = deleting ? tr("删除阵型", "Delete formation") : tr("覆盖阵型", "Overwrite formation")
        return Alert(title: Text(title), message: Text("「\(change.id)」"),
          primaryButton: .destructive(Text(deleting ? tr("删除", "Delete") : tr("覆盖", "Overwrite"))) {
            perform(deleting ? "delete" : "save", change.id)
          }, secondaryButton: .cancel(Text(tr("取消", "Cancel"))))
      }
    }
    .task(id: deviceOnly) { await refresh() }
    .onChange(of: account.ref) { dismiss() }
    .interactiveDismissDisabled(busy && !ref.isEmpty)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
  }

  private func refresh() async {
    problem = ""
    ref = ""
    revisions = [:]
    guard cloud else { return }
    busy = true
    defer { busy = false }
    do {
      let list = try await account.post(FlagFormations.path, ["action": "list"])
      guard !list["ref"].text.isEmpty else { throw MemberError(tr("请重新登录", "Please sign in again.")) }
      for item in list["items"].rows { revisions[item["name"].text] = item["revision"].text }
      ref = list["ref"].text
    } catch { problem = error.localizedDescription }
  }

  private func perform(_ action: String, _ item: String) {
    guard ready else { return }
    busy = true
    problem = ""
    Task {
      defer { busy = false }
      do {
        var loaded: [String] = []
        if cloud {
          var body: [String: Any] = ["action": action, "ref": ref, "name": item]
          if let revision = revisions[item] { body["revision"] = revision }
          if action == "save" { body["pieces"] = pieces }
          let result = try await account.post(FlagFormations.path, body)
          loaded = result["pieces"].strings
          if action == "delete" { revisions[item] = nil }
        } else if action == "load" {
          loaded = local[item] ?? []
        } else {
          local[item] = action == "save" ? pieces : nil
          UserDefaults.standard.set(local, forKey: FlagFormations.key)
        }
        if action == "load" {
          guard FlagFormations.valid(loaded, army: pieces) else {
            throw MemberError(tr("阵型无效，棋盘未更改", "Invalid formation. Board unchanged."))
          }
          apply(loaded)
        }
        if action != "delete" { dismiss() }
      } catch { problem = error.localizedDescription }
    }
  }
}
