import SwiftUI

// The server ties a private mark to the piece's origin, not the occupied square.
struct FlagNote: Identifiable {
  let id: String
  let ranks: [String]
  static let options = [
    "司令", "军长", "师长", "旅长", "团长", "营长", "连长", "排长", "工兵", "炸弹", "地雷", "旗",
  ]

  static func token(_ state: Field, at cell: Int) -> String? {
    let piece = state["board"][cell].text
    guard state["markHints"].exists, state["result"].text.isEmpty, piece.hasSuffix("?") else {
      return nil
    }
    let origin = state["markHints"][String(cell)]["origin"]
    return String(piece.prefix(1)) + String(origin.exists ? origin.int : cell)
  }

  init?(_ state: Field, at cell: Int) {
    guard let key = Self.token(state, at: cell) else { return nil }
    id = key
    ranks = state["marks"][String(cell)]["ranks"].strings
  }

  func cell(in state: Field) -> Int? {
    state["board"].strings.indices.first { Self.token(state, at: $0) == id }
  }

  static func names(_ ranks: [String]) -> String {
    ranks.map { gameText($0 == "旗" ? "军旗" : $0) }.joined(separator: " / ")
  }

  static func label(_ ranks: [String]) -> String {
    ranks.isEmpty ? "" : tr(" · 疑似 ", " · Possibly ") + names(ranks)
  }

  static func symbol(_ ranks: [String]) -> String {
    let english = ["C", "G", "D", "B", "R", "N", "Co", "P", "E", "X", "M", "F"]
    let initials = ranks.compactMap { r in options.firstIndex(of: r).map { english[$0] } }.joined()
    let short = ranks.map { $0 == "地雷" ? "雷" : String($0.prefix(1)) }.joined()
    return tr(ranks.count == 1 ? names(ranks) : short, initials)
  }
}

struct FlagNoteEditor: View {
  let note: FlagNote
  let state: Field
  var reference: (() -> Void)?
  let save: ([String]) -> Void
  @State private var picked: [String] = []
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    let cell = note.cell(in: state)
    let hint = state["markHints"][String(cell ?? -1)]
    let army = gameText(FlagMap.names[String(note.id.prefix(1))] ?? "")
    ScrollView {
      VStack(spacing: 12) {
        HStack {
          Label(army + tr(" · 私人标注", " · Private note"), systemImage: "lock.fill")
            .font(.headline)
          Spacer()
          Text("\(picked.count) / 3").monospacedDigit().foregroundStyle(Color.sand)
          Button { dismiss() } label: {
            Image(systemName: "xmark.circle.fill").font(.title2).frame(width: 40, height: 40)
          }.accessibilityLabel(tr("取消", "Cancel"))
        }
        if !hint["losses"].strings.isEmpty {
          Text(tr("击败我方 ", "Defeated ") + FlagNote.names(hint["losses"].strings))
            .font(.subheadline)
        }
        let possible = hint["possible"].strings
        if (1...3).contains(possible.count) {
          Text(tr("可能是 ", "Possible ") + FlagNote.names(possible)).font(.subheadline)
        }
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 8) {
          ForEach(FlagNote.options, id: \.self) { rank in
            let on = picked.contains(rank)
            Button {
              if on { picked.removeAll { $0 == rank } } else { picked.append(rank) }
            } label: {
              Text(FlagNote.names([rank])).font(.subheadline.bold()).lineLimit(1)
                .minimumScaleFactor(0.62).frame(maxWidth: .infinity, minHeight: 42)
                .foregroundStyle(on ? Color.black : .white)
                .background(on ? Color.sand : Color.white.opacity(0.11), in: RoundedRectangle(cornerRadius: 9))
            }
            .disabled(!on && picked.count >= 3)
            .accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("flag-note-" + rank)
          }
        }
        HStack {
          Button(tr("清除", "Clear")) {
            dismiss()
            save([])
          }.disabled(note.ranks.isEmpty).accessibilityIdentifier("flag-note-clear")
          Spacer()
          if let reference {
            Button(tr("聊天引用暗子", "Link piece")) {
              dismiss()
              reference()
            }.accessibilityIdentifier("flag-note-link")
          }
          Button(tr("保存", "Save")) {
            dismiss()
            save(picked)
          }.buttonStyle(.borderedProminent).foregroundStyle(.black).disabled(picked.isEmpty)
            .accessibilityIdentifier("flag-note-save")
        }.buttonStyle(.bordered)
      }.padding(16)
    }
    .arenaSwipeBack { dismiss() }
    .onAppear { picked = note.ranks }
    .onChange(of: cell, initial: true) { _, index in if index == nil { dismiss() } }
    .presentationDetents([.height(300 + (hint.exists ? 57 : 0)), .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Color(rgb: 0x101d43))
    .tint(Color.sand)
    .preferredColorScheme(.dark)
  }
}
