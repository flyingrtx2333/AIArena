import SwiftUI

struct MysteryDraft {
  var choice = ""
  var text = ""
  private var suggestion = ""

  mutating func select(_ key: String, prompt: Field) {
    guard prompt["choices"][key].exists else { return }
    let next = prompt["drafts"][key].text
    if text.isEmpty || text == suggestion { text = next }
    suggestion = next
    choice = key
  }

  func message(_ prompt: Field) -> RoomSpeech {
    RoomSpeech(text, limit: prompt["limit"].int)
  }

  func canSubmit(_ prompt: Field) -> Bool {
    prompt["choices"][choice].exists && message(prompt).canSend(required: true)
  }
}

struct MysteryActions: View {
  let game: MysteryCase
  let prompt: Field
  let busy: Bool
  let act: (String, String) -> Void
  @State private var draft = MysteryDraft()
  @State private var mode = "keep"
  @State private var speech = ""
  @FocusState private var typing: Bool
  private var choices: Field { prompt["choices"] }
  private var challenge: Bool { game.state["phase"].text == "challenge" }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(gameText(prompt["title"].text)).font(.headline)
      if prompt["limit"].int > 0 {
        if challenge {
          Picker(tr("证物", "Evidence"), selection: $mode) {
            Text(tr("保留", "Keep")).tag("keep")
            Text(tr("公开", "Reveal")).tag("show")
            if choices.keys.contains(where: { $0.hasPrefix("forge:") }) {
              Text(tr("出示仿件", "Show copy")).tag("forge")
            }
          }.pickerStyle(.segmented)
            .onChange(of: mode) { _, value in
              if let seat = draft.choice.split(separator: ":").last {
                draft.select(value + ":" + seat, prompt: prompt)
              }
            }
        }
        let keys = choices.keys.filter { !challenge || $0.hasPrefix(mode + ":") }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: challenge ? 88 : 134))], spacing: 7) {
          ForEach(keys, id: \.self) { key in
            let selected = draft.choice == key
            let target = String(key.split(separator: ":").last ?? "")
            Button {
              draft.select(key, prompt: prompt)
            } label: {
              HStack(spacing: 4) {
                if challenge { RoomFaces(game.room["seats"]).face(target, size: 22) }
                Text(challenge ? game.name(target) : gameText(choices[key].text))
                  .font(.subheadline.bold()).lineLimit(2).minimumScaleFactor(0.78)
              }.frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(selected ? Color.sand : .white)
                .background(selected ? Color.sand.opacity(0.15) : .white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Color.sand : .clear))
            }.buttonStyle(.plain).accessibilityIdentifier("case-choice-" + key)
              .accessibilityAddTraits(selected ? .isSelected : [])
          }
        }.onAppear {
          if keys.count == 1 && draft.choice.isEmpty { draft.select(keys[0], prompt: prompt) }
        }
        TextField(tr("输入发言", "Message"), text: $draft.text, axis: .vertical)
          .lineLimit(2...6).focused($typing).padding(12).plate(10)
          .accessibilityIdentifier("case-draft")
          .toolbar {
            ToolbarItem(placement: .keyboard) { Button(tr("完成", "Done")) { typing = false } }
          }
        HStack {
          RoomSpeechCounter(message: draft.message(prompt))
          Spacer()
          Button {
            guard draft.canSubmit(prompt) else { return }
            typing = false
            act(draft.choice, draft.message(prompt).line)
          } label: {
            Text(tr("确认发言", "Send")).font(.subheadline.bold()).frame(minHeight: 32)
          }.buttonStyle(.borderedProminent).tint(Color.sand).foregroundStyle(.black)
            .disabled(!draft.canSubmit(prompt)).accessibilityIdentifier("case-send")
        }
      } else {
        RoomActionChoices(prompt: prompt, speech: $speech, busy: busy, act: act)
      }
    }.disabled(busy)
  }
}
