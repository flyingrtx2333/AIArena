import SwiftUI

struct ArmyHistory: View {
  let state: Field
  let seats: Field
  let seat: String
  let faces: RoomFaces
  let short: Bool
  let canChat: Bool
  let markGame: String
  let composing: FocusState<Bool>.Binding
  let onChat: (([String: Any]) async throws -> Void)?
  @Binding var piece: String?
  var replay = false

  private enum Picker { case people, expressions }
  @State private var picker: Picker?
  @State private var chat = true
  @State private var text = ""
  @State private var expression = ""
  private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSend: Bool {
    (!trimmed.isEmpty || !expression.isEmpty) && trimmed.unicodeScalars.count <= 18
  }
  @State private var recipient = ""
  @State private var quote: Field?
  @State private var sending = false
  @State private var error = ""
  @State private var atBottom = true
  @State private var unread = false
  @State private var visibleCount = 40
  @Environment(\.accessibilityReduceMotion) private var reduce

  private static let expressions: [(key: String, emoji: String)] = [
    ("laugh", "😄"), ("cackle", "😂"), ("smug", "😏"), ("doubt", "🤨"), ("startle", "😮"),
    ("cry", "😭"), ("fury", "😤"), ("sweat", "😅"), ("wink", "😉"), ("fierce", "😠"),
    ("sigh", "😮‍💨"), ("pout", "🥺"), ("squeeze", "😣"), ("grit", "😬"), ("star", "🤩"),
    ("blank", "😶"), ("bashful", "🫣"), ("dizzy", "😵"), ("love", "😍"),
  ]
  static let emojiMap = Dictionary(uniqueKeysWithValues: expressions.map { ($0.key, $0.emoji) })

  private var recipients: [String] {
    seats.keys.filter { $0 != seat && state["players"][$0]["alive"].flag }
  }

  private func name(_ side: String) -> String {
    let label = Cast.roomName(seats[side])
    return label.isEmpty ? gameText(FlagMap.names[side] ?? side) : label
  }

  private func messageID(_ row: Field) -> String {
    let id = row["id"].text
    return id.isEmpty ? "\(row["turn"].int):\(row["seat"].text)" : id
  }

  private func line(_ row: Field) -> String {
    let face = Self.emojiMap[row["expression"].text] ?? ""
    let link = row["square"].exists ? "◇ " + FlagVision.location(row["square"].int) : ""
    let text = row["quip"].text
    let message = seats[row["seat"].text]["human"].flag ? text : gameText(text)
    return [link, face, message].filter { !$0.isEmpty }.joined(separator: " ")
  }

  private func send() {
    guard let onChat, canChat, canSend, !sending else { return }
    var payload: [String: Any] = [
      "markGame": markGame, "text": trimmed, "expression": expression, "to": recipient,
    ]
    if let piece {
      payload["piece"] = piece
    } else if let quote {
      payload["quote"] = messageID(quote)
    }
    sending = true
    picker = nil
    error = ""
    Task {
      defer { sending = false }
      do {
        try await onChat(payload)
        text = ""
        expression = ""
        recipient = ""
        quote = nil
        piece = nil
        chat = true
      } catch {
        self.error = error.localizedDescription
      }
    }
  }

  var body: some View {
    let rows = state["chat"].rows
    VStack(spacing: 0) {
      if !short {
        HStack(spacing: 16) {
          tab(true, tr("棋桌聊天", "Table chat"), count: rows.count)
          tab(false, gameText("行军记录"))
          Spacer(minLength: 0)
          Text(tr("未交战 \(state["quiet"].int) / 70", "Quiet \(state["quiet"].int) / 70"))
            .font(.system(size: 11, weight: .medium).monospacedDigit())
            .foregroundStyle(Color(rgb: 0xc4d5f2))
        }
        .overlay(alignment: .bottom) { Divider() }
      }
      if chat {
        conversation(rows)
      } else {
        ScrollView { moves }
      }
      if canChat && onChat != nil {
        composer
      }
    }
    .onAppear { if replay { chat = false } }
    .onChange(of: recipients) { _, options in
      if !recipient.isEmpty && !options.contains(recipient) {
        recipient = ""
        quote = nil
        error = tr("对方已出局，请重新选择", "Player eliminated. Choose again.")
      }
    }
    .onChange(of: canChat) { _, enabled in
      if !enabled { picker = nil }
    }
    .onChange(of: piece) { _, token in
      if token != nil {
        chat = true
        picker = nil
        quote = nil
      }
    }
  }

  private func tab(_ isChat: Bool, _ label: String, count: Int = 0) -> some View {
    Button {
      chat = isChat
      picker = nil
      composing.wrappedValue = false
    } label: {
      HStack(spacing: 5) {
        Text(label).font(.system(size: 14, weight: .bold))
        if count > 0 {
          Text("\(count)")
            .font(.system(size: 10, weight: .bold).monospacedDigit())
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(.white.opacity(0.12), in: Capsule())
        }
      }
      .lineLimit(1)
      .foregroundStyle(chat == isChat ? Color.sand : Color(rgb: 0xc4d5f2))
      .frame(minHeight: 36)
      .overlay(alignment: .bottom) {
        if chat == isChat { Rectangle().fill(Color.sand).frame(height: 2) }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(isChat ? "room-chat" : "room-log")
    .accessibilityAddTraits(chat == isChat ? .isSelected : [])
  }

  private func conversation(_ rows: [Field]) -> some View {
    let parents = Dictionary(rows.map { (messageID($0), $0) }, uniquingKeysWith: { _, new in new })
    return ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if rows.count > visibleCount {
            Button(tr("查看更早消息", "Earlier messages")) { visibleCount += 40 }
              .font(.caption.bold()).frame(maxWidth: .infinity, minHeight: 36)
          }
          ForEach(rows.indices.suffix(visibleCount), id: \.self) { i in
            let row = rows[i]
            message(row, parent: parents[row["quote"].text])
          }
          Color.clear.frame(height: 1).id("latest")
            .onGeometryChange(for: Bool.self) { geo in
              let bottom = geo.frame(in: .scrollView).maxY
              return bottom <= (geo.bounds(of: .scrollView)?.height ?? 0) + 24
            } action: { visible in
              atBottom = visible
              if visible { unread = false }
            }
        }
      }
      .defaultScrollAnchor(.bottom)
      // Resolve the initial position after the room has laid out its navigation bar and chat.
      .task {
        await Task.yield()
        if !Task.isCancelled { proxy.scrollTo("latest", anchor: .bottom) }
      }
      .scrollDismissesKeyboard(.interactively)
      .overlay {
        if rows.isEmpty && picker == nil {
          Text(tr("还没人开口", "No messages yet")).font(.caption).foregroundStyle(.secondary)
        }
      }
      .overlay(alignment: .bottomTrailing) {
        if unread && !atBottom {
          Button {
            proxy.scrollTo("latest", anchor: .bottom)
          } label: {
            Label(tr("新消息", "New messages"), systemImage: "arrow.down")
              .font(.caption.bold()).padding(7).background(.regularMaterial, in: Capsule())
          }
        }
      }
      .onChange(of: rows.last.map(messageID)) { _, _ in
        if atBottom || rows.last?["seat"].text == seat {
          withAnimation(reduce ? nil : .easeOut(duration: 0.18)) {
            proxy.scrollTo("latest", anchor: .bottom)
          }
        } else {
          visibleCount += 1
          unread = true
        }
      }
    }
  }

  private func message(_ row: Field, parent: Field?) -> some View {
    let side = row["seat"].text
    let target = row["to"].text
    let reply = canChat && !sending && recipients.contains(side)
    let content = HStack(alignment: .top, spacing: 8) {
      faces.face(side, size: 29)
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 5) {
          Text(name(side)).font(.system(size: 12, weight: .bold))
            .foregroundStyle(Color(rgb: ArmyPaint(side).tint))
          if !target.isEmpty { Text("→ " + name(target)).font(.caption2) }
          Spacer(minLength: 0)
          Text("#\(row["turn"].int)").font(.system(size: 10, design: .monospaced))
        }
        .foregroundStyle(Color(rgb: 0xb5caf0)).lineLimit(1)
        if let parent {
          Text("↪ " + line(parent)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
        }
        Text(line(row)).font(.system(size: 14)).foregroundStyle(.white)
      }
    }
    .padding(.vertical, 6).contentShape(Rectangle())
    return Group {
      if reply {
        Button {
          recipient = side
          piece = nil
          quote = row
          picker = nil
          composing.wrappedValue = true
        } label: {
          content
        }
        .buttonStyle(.plain)
      } else {
        content.accessibilityElement(children: .combine)
      }
    }
    .accessibilityIdentifier("room-message-" + messageID(row))
  }

  private var composer: some View {
    VStack(spacing: 4) {
      if let picker {
        if picker == .people {
          HStack(spacing: 4) {
            ForEach([""] + recipients, id: \.self) { side in
              Button {
                recipient = side
                quote = nil
                self.picker = nil
                composing.wrappedValue = true
              } label: {
                HStack(spacing: 3) {
                  if !side.isEmpty { faces.face(side, size: 22) }
                  Text(side.isEmpty ? tr("全桌", "All") : name(side))
                    .font(.system(size: 12, weight: .medium)).lineLimit(1).minimumScaleFactor(0.75)
                }
                .padding(.horizontal, 5).frame(
                  maxWidth: side.isEmpty ? nil : .infinity, minHeight: 36
                )
                .background(
                  Color.white.opacity(side == recipient ? 0.19 : 0.07),
                  in: RoundedRectangle(cornerRadius: 8))
              }
              .accessibilityIdentifier("room-to-" + (side.isEmpty ? "all" : side))
            }
          }
        } else {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
              ForEach(Self.expressions, id: \.key) { item in
                Button {
                  expression = expression == item.key ? "" : item.key
                  self.picker = nil
                } label: {
                  Text(item.emoji).font(.system(size: 22)).frame(width: 38, height: 38)
                }
                .accessibilityAddTraits(expression == item.key ? .isSelected : [])
                .accessibilityIdentifier("room-expression-" + item.key)
              }
            }
          }
        }
      } else if piece != nil || quote != nil {
        Button {
          self.quote = nil
          piece = nil
        } label: {
          HStack {
            Text(quote.map { "↪ " + line($0) } ?? tr("◇ 这枚暗子", "◇ Hidden piece")).lineLimit(1)
            Spacer()
            Image(systemName: "xmark.circle.fill")
          }.font(.caption).foregroundStyle(Color(rgb: 0xd3e2ff))
        }
      }
      if !error.isEmpty {
        Text(error).font(.caption).foregroundStyle(Color(rgb: 0xffacae)).lineLimit(2)
      }
      input
    }
    .buttonStyle(.plain)
    .padding(.vertical, short ? 2 : 6)
    .disabled(sending)
    .layoutPriority(1)
  }

  private var input: some View {
    let count = trimmed.unicodeScalars.count
    return HStack(spacing: 4) {
      Button {
        picker = picker == .people ? nil : .people
      } label: {
        HStack(spacing: 3) {
          if !recipient.isEmpty { faces.face(recipient, size: 22) }
          Text(recipient.isEmpty ? tr("全桌", "All") : "@" + name(recipient))
            .lineLimit(1).truncationMode(.tail).frame(maxWidth: recipient.isEmpty ? nil : 76)
          Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
        }
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(
          recipient.isEmpty ? Color(rgb: 0xd1e4ff) : Color(rgb: ArmyPaint(recipient).tint)
        )
        .padding(.horizontal, 6).frame(minHeight: 36)
        .background(Color.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 8))
      }
      .layoutPriority(1).accessibilityIdentifier("room-address")
      let hint = tr("公开聊天", "Public chat")
      TextField(hint, text: $text, prompt: Text(hint).foregroundStyle(Color(rgb: 0xa7b6d3)))
        .font(.system(size: 15)).frame(minWidth: 74, minHeight: 36)
        .padding(.horizontal, 3)
        .accessibilityIdentifier("room-input")
        .focused(composing)
        .submitLabel(.send)
        .onSubmit { send() }
        .onChange(of: text) { old, value in
          error = ""
          if value.count > old.count, value.last == "@" || value.last == "＠" {
            text = String(value.dropLast())
            picker = .people
          }
        }
        .onChange(of: composing.wrappedValue) { _, focused in
          if focused { chat = true }
        }
      Button {
        picker = picker == .expressions ? nil : .expressions
      } label: {
        Group {
          if let emoji = Self.emojiMap[expression] { Text(emoji) }
          else { Image(systemName: "face.smiling") }
        }
        .font(.system(size: 20))
        .foregroundStyle(picker == .expressions ? Color.sand : Color(rgb: 0xc4d5f2))
        .frame(width: 36, height: 36)
      }
      .accessibilityLabel(tr("表情", "Expressions"))
      .accessibilityValue(Self.emojiMap[expression] ?? "")
      .accessibilityIdentifier("room-emojis")
      Button {
        send()
      } label: {
        VStack(spacing: 0) {
          Text(tr("发送", "Send")).font(.system(size: 14, weight: .bold))
          if count >= 14 { Text("\(count)/18").font(.caption2.monospacedDigit()) }
        }
        .foregroundStyle(Color(rgb: 0x2c2010))
        .frame(width: 52, height: 36)
        .background(count > 18 ? Color(rgb: 0xffacae) : .sand, in: RoundedRectangle(cornerRadius: 8))
      }
      .disabled(!canSend).opacity(canSend || count > 18 ? 1 : 0.55)
      .accessibilityIdentifier("room-send")
      if composing.wrappedValue {
        Button {
          picker = nil
          composing.wrappedValue = false
        } label: {
          Image(systemName: "keyboard.chevron.compact.down").frame(width: 32, height: 36)
        }
        .accessibilityLabel(tr("收起键盘", "Hide keyboard"))
        .accessibilityIdentifier("room-keyboard-hide")
      }
    }
    .padding(4)
    .background(Color(rgb: 0x0b1636), in: RoundedRectangle(cornerRadius: 12))
    .overlay(
      RoundedRectangle(cornerRadius: 12).stroke(
        Color.ice.opacity(composing.wrappedValue ? 0.7 : 0.24)))
  }

  private var moves: some View {
    let logRows = state["log"].rows
    return LazyVStack(alignment: .leading, spacing: 5) {
      if !replay {
        HStack(spacing: 12) {
          Label(gameText("可行军"), systemImage: "smallcircle.filled.circle.fill")
            .foregroundStyle(Color.lagoon)
          Label(gameText("可进攻"), systemImage: "scope")
            .foregroundStyle(.orange)
          Spacer()
        }
        .font(.caption2)
        .padding(.vertical, 2)
      }

      if logRows.isEmpty {
        Text(gameText("暂无行军记录"))
          .font(.caption)
          .foregroundStyle(Color(rgb: 0xc4d5f2))
          .padding(.vertical, 10)
      } else {
        ForEach(logRows.indices, id: \.self) { i in
          let event = logRows[i]
          let s = event["seat"].text
          let army = gameText(FlagMap.names[s] ?? s)
          let name = Cast.roomName(seats[s])
          let toCell = event["path"].numbers.last
          let target =
            FlagMap.names[event["enemy"].text].map(gameText)
            ?? (toCell.map { FlagVision.location($0) } ?? "")
          let outcome = event["outcome"].text.isEmpty ? event["text"].text : event["outcome"].text
          let outSeat = event["out"].keys.first
          let revealSeat = event["reveal"].strings.first

          HStack(spacing: 7) {
            Text(String(format: "%02d", event["turn"].int))
              .font(.system(size: 12, weight: .bold, design: .monospaced))
              .foregroundStyle(Color(rgb: 0xc4d5f2))
            Text(army)
              .font(.system(size: 12, weight: .bold))
              .foregroundStyle(Color(rgb: ArmyPaint(s).tint))
            if !name.isEmpty {
              Text(name)
                .font(.system(size: 11))
                .foregroundStyle(Color(rgb: 0xc4d5f2))
                .lineLimit(1)
            }
            if !target.isEmpty {
              Image(systemName: "arrow.right")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Color(rgb: 0x9db4df))
              Text(target)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.92))
                .lineLimit(1)
            }
            Text(FlagText.outcome(outcome))
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(event["enemy"].text.isEmpty ? .white.opacity(0.92) : Color.sand)
            Spacer(minLength: 2)
            if let outSeat {
              Text(FlagText.loss(outSeat, "出局"))
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Color(rgb: 0xffa0a3))
            } else if let revealSeat {
              Text(FlagText.loss(revealSeat, "亮旗"))
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Color.sand)
            }
          }
          .padding(.vertical, 6)
          Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.14)).frame(height: 1)
        }
      }
    }
  }
}
