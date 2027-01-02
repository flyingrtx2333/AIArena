import SwiftUI
import Translation

struct ArenaOriginalText: View {
  let value: String
  @State private var translating = false
  init(_ value: String) { self.value = value }

  @ViewBuilder var body: some View {
    if #available(iOS 17.4, *), ArenaLanguage.isEnglish,
       value.unicodeScalars.contains(where: { $0.properties.isIdeographic }) {
      VStack(alignment: .leading, spacing: 3) {
        Text(value).textSelection(.enabled)
        Button("Translate") { translating = true }
          .font(.caption.bold()).foregroundStyle(Color.ice).buttonStyle(.plain)
          .translationPresentation(isPresented: $translating, text: value)
      }
    } else {
      Text(value)
    }
  }
}

enum ReplaySubtitles {
  private struct Line: Decodable { let original, subtitle: String }
  private static let lines = (try? ArenaAPI.resource("mafia-51-en", as: [Line].self)) ?? []

  // These are published, edited lines from one public, finished match.
  // Keep every event's visibility, seat, target and index unchanged.
  static func display(_ log: [Field], for match: Replay, language: String = ArenaLanguage.code) -> [Field] {
    guard match.kind == .mafia, language != "zh-Hans" else { return log }
    let translated = language == "en" && match.key == "mafia-51-1798397396"
    guard translated || language == "zh-Hant" else { return log }
    return log.enumerated().map { index, line in
      guard ["speech", "farewell", "whisper"].contains(line["type"].text) else { return line }
      let text = line["text"].text
      if translated {
        guard lines.indices.contains(index), lines[index].original == text,
              !lines[index].subtitle.isEmpty else { return line }
        return line.adding(["text": Field(lines[index].subtitle)])
      }
      return line.adding(["text": Field(ArenaLanguage.traditional(text))])
    }
  }
}

struct FilmCaption: Decodable {
  let start, end: Double
  let text: String
  static func load(_ film: Highlight) -> [Self] {
    guard film.supported, let cues = try? ArenaAPI.resource("captions-" + film.id, as: [Self].self),
          let last = cues.last, last.end <= Double(film.duration) + 1 else { return [] }
    return cues
  }
}

extension Highlight {
  private static let translations = (try? ArenaAPI.resource("highlights-en", as: [String: String].self)) ?? [:]
  var gameKind: Game? { Game(rawValue: String(id.prefix { $0 != "-" })) }
  var coverScene: String {
    if id.hasPrefix("moto-") { return "cover-moto" }
    return gameKind.map { "stage-" + $0.id } ?? "hall"
  }
  var localizedTitle: String { tr(title, Self.translations[title] ?? title) }
  var seriesTitle: String {
    let series = gameKind?.title ?? Self.translations[game] ?? game
    let number = ["第一期": 1, "第二期": 2, "第三期": 3, "第四期": 4][episode]
    return tr(game + " · " + episode, series + (number.map { " · Ep. \($0)" } ?? ""))
  }
  var captioned: Bool {
    supported && Bundle.main.url(forResource: "captions-" + id, withExtension: "json") != nil
  }
  var languageLabel: String {
    if ArenaLanguage.isEnglish { return captioned ? "Mandarin · EN captions" : "Mandarin" }
    return tr("中文原声", "Mandarin")
  }
  static func chapter(_ title: String) -> String { tr(title, translations[title] ?? title) }
}
