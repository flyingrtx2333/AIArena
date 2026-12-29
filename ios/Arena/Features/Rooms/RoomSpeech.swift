import SwiftUI

// The room API measures Python string length and accepts single-line messages.
// Keep the original editor contents intact, including marked text and emoji.
struct RoomSpeech {
  let line: String
  let limit: Int

  init(_ text: String, limit: Int) {
    self.limit = limit
    line = text.replacingOccurrences(of: "\r\n", with: " ")
      .components(separatedBy: CharacterSet.newlines.union(.init(charactersIn: "\t")))
      .joined(separator: " ")
  }

  var count: Int { line.unicodeScalars.count }
  var excess: Int { max(0, count - limit) }
  func canSend(required: Bool) -> Bool {
    excess == 0 && (!required || !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }
}

struct RoomSpeechCounter: View {
  let message: RoomSpeech
  var body: some View {
    let excess = message.excess
    return Text(excess > 0
      ? tr("超出 \(excess) 字", "\(excess) over limit")
      : "\(message.count) / \(message.limit)")
      .font(.caption.monospacedDigit())
      .foregroundStyle(excess > 0 ? Color(rgb: 0xffa0a3) : message.count == message.limit ? .sand : .dim)
      .fixedSize(horizontal: true, vertical: false)
      .accessibilityIdentifier("speech-count")
  }
}

struct RoomActionChoices: View {
  let prompt: Field
  @Binding var speech: String
  let busy: Bool
  let act: (String, String) -> Void
  @FocusState private var editing: Bool

  var body: some View {
    let limit = prompt["limit"].int
    let message = RoomSpeech(limit > 0 ? speech : "", limit: limit)
    if limit > 0 {
      VStack(alignment: .trailing, spacing: 6) {
        TextField(
          prompt["text"].text.isEmpty ? tr("输入发言", "Message") : gameText(prompt["text"].text),
          text: $speech, axis: .vertical
        )
        .focused($editing).lineLimit(1...5).padding(12).plate(12)
        .accessibilityIdentifier("room-speech")
        RoomSpeechCounter(message: message)
      }
      .toolbar {
        ToolbarItem(placement: .keyboard) {
          Button(tr("完成", "Done")) { editing = false }
        }
      }
    }
    let choices = prompt["choices"]
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 128))], spacing: 8) {
      ForEach(choices.keys.isEmpty ? [""] : choices.keys, id: \.self) { option in
        Button {
          act(option, message.line)
        } label: {
          Text(choices[option].text.isEmpty ? tr("确认", "Confirm") : gameText(choices[option].text))
            .frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.bordered)
        .disabled(busy || !message.canSend(required: prompt["required"].flag))
      }
    }
  }
}
