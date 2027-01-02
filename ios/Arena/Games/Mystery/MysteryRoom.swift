import SwiftUI

enum MysteryBook: String, CaseIterable {
  case fog, rail, snow
  var title: String {
    switch self {
    case .fog: tr("雾港第七声", "Seventh Chime")
    case .rail: tr("零点卧铺", "Midnight Sleeper")
    case .snow: tr("雪线静默", "Silent Snowline")
    }
  }
}

struct MysteryBooks: View {
  let current: String
  let canChoose: Bool
  let choose: (String) -> Void

  var body: some View {
    if canChoose {
      HStack(spacing: 8) {
        ForEach(MysteryBook.allCases, id: \.self) { book in
          let selected = book.rawValue == current
          Button { if !selected { choose(book.rawValue) } } label: {
            VStack(spacing: 7) {
              Color.clear.frame(height: 80)
                .background { Artwork(name: "mystery-" + book.rawValue).scaledToFill() }
                .clipped()
                .overlay(alignment: .topTrailing) {
                  if selected {
                    Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
                      .foregroundStyle(.black, Color.sand).padding(6)
                  }
                }
              Text(book.title).font(.caption.bold()).lineLimit(2).minimumScaleFactor(0.8)
                .padding(.horizontal, 3).padding(.bottom, 9)
            }
            .background(selected ? Color.sand.opacity(0.12) : .white.opacity(0.06))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(selected ? Color.sand : .clear, lineWidth: 2))
          }.buttonStyle(.plain).accessibilityIdentifier("book-" + book.rawValue)
            .accessibilityAddTraits(selected ? .isSelected : [])
        }
      }
    } else if let book = MysteryBook(rawValue: current) {
      Label(book.title, systemImage: "book.closed").foregroundStyle(Color.sand)
    }
  }
}

struct MysteryCase {
  let room: Field
  let state: Field
  init(room: Field, state: Field? = nil) {
    self.room = room
    self.state = state ?? room["state"]
  }
  var me: String { room["me"].text }
  var book: MysteryBook? { MysteryBook(rawValue: state["script"].text) }
  var log: [Field] { state["log"].rows }
  var solution: Field {
    guard room["phase"].text == "finished", state["phase"].text == "done",
      !state["result"].text.isEmpty else { return Field() }
    return state["solution"]
  }
  // Only the projection for this participant. Never derive a hand from the end-game roles.
  var mine: Field {
    guard !me.isEmpty, state["players"][me].exists, room["seats"][me]["human"].flag else { return Field() }
    return state["mine"]
  }
  func name(_ seat: String) -> String {
    let label = state["players"][seat]["name"].text
    return label.isEmpty ? seat : label
  }
}

struct MysteryHeader: View {
  let game: MysteryCase
  @State private var showingMine = false
  @Environment(\.scenePhase) private var phase

  var body: some View {
    HStack(alignment: .bottom) {
      VStack(alignment: .leading, spacing: 5) {
        Text(game.book?.title ?? tr("剧本杀", "Mystery")).font(.system(.title3, design: .serif, weight: .bold))
        let speaker = game.state["speaker"].text
        Text([gameText(game.state["label"].text), game.name(speaker)].filter { !$0.isEmpty }
          .joined(separator: " · ")).font(.subheadline.bold()).foregroundStyle(Color.sand)
      }
      Spacer(minLength: 4)
      if game.mine.exists {
        Button { showingMine = true } label: {
          Label(tr("我的剧本", "My role"), systemImage: "lock.fill")
            .font(.subheadline.bold()).foregroundStyle(Color.sand)
            .padding(.horizontal, 12).frame(minHeight: 44).background(.black.opacity(0.64), in: Capsule())
        }.accessibilityIdentifier("case-private")
      }
    }
    .padding(14).frame(minHeight: 102, alignment: .bottom)
    .background {
      if let book = game.book {
        Artwork(name: "mystery-" + book.rawValue).scaledToFill()
          .overlay(LinearGradient(colors: [.black.opacity(0.08), .black.opacity(0.88)],
                                  startPoint: .top, endPoint: .bottom))
      }
    }
    .clipShape(RoundedRectangle(cornerRadius: 15))
    .onChange(of: phase) { if phase != .active { showingMine = false } }
    .sheet(isPresented: $showingMine) {
      NavigationStack {
        if phase == .active && game.mine.exists {
          ScrollView {
            VStack(alignment: .leading, spacing: 14) {
              let player = game.state["players"][game.me]
              HStack {
                Text(game.name(game.me)).font(.title2.bold())
                Text(game.mine["role"].text).font(.headline).foregroundStyle(Color.sand)
              }
              Text(["job", "group", "mark"].map { player[$0].text }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(Color.dim)
              Divider()
              note(tr("秘密", "Secret"), "secret")
              note(tr("记忆", "Memory"), "memory")
              note(tr("线索", "Lead"), "lead")
              note(tr("作案经过", "Crime"), "crime")
              note(tr("答案", "Answer"), "answer")
              if !game.mine["hand"].keys.isEmpty {
                Divider()
                Label(tr("手中证物", "Your evidence"), systemImage: "tray.full").font(.headline)
                ForEach(game.mine["hand"].keys, id: \.self) { site in
                  MysteryNote(title: site, bodyText: game.mine["hand"][site].text)
                }
                note(tr("仿件", "Forgery"), "copy")
              }
            }.padding(20).frame(maxWidth: .infinity, alignment: .leading)
          }
          .background(Color.ink.ignoresSafeArea())
          .privacySensitive()
          .navigationTitle(tr("我的剧本", "My role")).navigationBarTitleDisplayMode(.inline)
          .toolbar { Button(tr("收起", "Close")) { showingMine = false } }
        }
      }.preferredColorScheme(.dark)
    }
  }

  @ViewBuilder private func note(_ title: String, _ key: String) -> some View {
    if !game.mine[key].text.isEmpty { MysteryNote(title: title, bodyText: game.mine[key].text) }
  }
}

private struct MysteryNote: View {
  let title: String
  let bodyText: String
  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(title).font(.footnote.bold()).foregroundStyle(Color.ice)
      Text(bodyText).font(.body).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
    }.frame(maxWidth: .infinity, alignment: .leading).padding(16).arenaSurface()
  }
}

struct MysteryRecords: View {
  let game: MysteryCase
  private enum Tab: Hashable { case log, evidence, votes, solution }
  @State private var selected: Tab = .log
  private var state: Field { game.state }
  private var faces: RoomFaces { RoomFaces(game.room["seats"]) }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
        ForEach(state["seats"].strings, id: \.self) { seat in
          let p = state["players"][seat]
          VStack(spacing: 4) {
            HStack(spacing: 4) {
              faces.face(seat, size: 23)
              Text(game.name(seat)).font(.subheadline.bold())
            }
            Text(p["job"].text).font(.caption)
            Text(p["group"].text + " · " + p["mark"].text).font(.caption2).foregroundStyle(Color.dim)
          }
          .lineLimit(1).minimumScaleFactor(0.75).padding(.vertical, 8)
          .frame(maxWidth: .infinity)
          .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(
            seat == state["speaker"].text ? Color.sand : seat == game.me ? Color.ice : .clear))
        }
      }
      Picker(tr("案卷", "Case file"), selection: $selected) {
        Text(tr("实录", "Log")).tag(Tab.log)
        Text(tr("证物", "Clues")).tag(Tab.evidence)
        Text(tr("投票", "Votes")).tag(Tab.votes)
        if game.solution.exists { Text(tr("结案", "Solution")).tag(Tab.solution) }
      }.pickerStyle(.segmented)
      switch selected {
      case .log:
        let events = game.log
        ForEach(events.indices, id: \.self) { i in
          let event = events[i]
          let target = event["suspect"].text.isEmpty ? event["reply_to"].text : event["suspect"].text
          VStack(alignment: .leading, spacing: 6) {
            if !event["seat"].text.isEmpty {
              HStack {
                Text(game.name(event["seat"].text)).fontWeight(.bold)
                if !target.isEmpty { Image(systemName: "arrow.right"); Text(game.name(target)) }
              }.font(.subheadline).foregroundStyle(Color.ice)
            }
            Text(event["text"].text).font(.subheadline).lineSpacing(4)
              .accessibilityIdentifier("case-event-\(events.count - i)")
            if !event["exhibit"].text.isEmpty {
              MysteryNote(title: event["site"].text, bodyText: event["exhibit"].text)
            }
          }
          Divider()
        }
      case .evidence:
        if state["evidence"].keys.isEmpty { empty(tr("暂无公开证物", "No evidence revealed")) }
        ForEach(state["evidence"].keys, id: \.self) { site in
          MysteryNote(title: site, bodyText: state["evidence"][site].text)
          Divider()
        }
      case .votes:
        let rounds = state["ballots"].rows
        if rounds.isEmpty { empty(tr("暂无投票结果", "No votes yet")) }
        ForEach(rounds.indices, id: \.self) { i in
          Text(tr("第 \(i + 1) 轮", "Round \(i + 1)")).font(.headline).foregroundStyle(Color.sand)
          ForEach(rounds[i].keys, id: \.self) { voter in
            HStack {
              faces.face(voter, size: 26)
              Text(game.name(voter))
              Spacer()
              Image(systemName: "arrow.right").foregroundStyle(Color.dim)
              Text(game.name(rounds[i][voter].text)).fontWeight(.semibold)
            }.font(.subheadline)
          }
        }
      case .solution:
        if game.solution.exists { MysterySolution(state: state, name: game.name) }
      }
    }
    .onChange(of: game.solution.exists, initial: true) { _, finished in
      if finished { selected = .solution }
      else if selected == .solution { selected = .log }
    }
  }

  private func empty(_ text: String) -> some View {
    Text(text).font(.subheadline).foregroundStyle(Color.dim).frame(maxWidth: .infinity).padding()
  }
}

struct MysterySolution: View {
  let state: Field
  let name: (String) -> String

  var body: some View {
    let end = state["solution"]
    let tie = tr("平票", "Tie")
    return VStack(alignment: .leading, spacing: 12) {
      Text(state["result"].text).font(.headline).foregroundStyle(Color.sand)
      if !end["team"].text.isEmpty {
        LabeledContent(tr("获胜阵营", "Winning team"), value: end["team"].text)
      }
      LabeledContent(tr("真凶", "Culprit"), value: name(end["culprit"].text))
      LabeledContent(tr("指认", "Accused"), value: end["picked"].exists ? name(end["picked"].text) : tie)
      MysteryNote(title: end["question"].text, bodyText: end["answer"].text)
      LabeledContent(tr("多数答案", "Group answer"), value: end["chosen"].exists ? end["chosen"].text : tie)
      ForEach(end["responses"].keys, id: \.self) { key in
        LabeledContent(name(key), value: end["responses"][key].text).font(.caption)
      }
      Divider()
      MysteryNote(title: tr("推理依据", "Proof"), bodyText: end["proof"].text)
      MysteryNote(title: tr("作案经过", "Crime"), bodyText: end["crime"].text)
    }.font(.subheadline)
  }
}
