import SwiftUI

enum DuelCast {
  // Animating an offset across the full sheet briefly exposes adjacent poses.
  // Cache a single crop per expression for both the table and its close-up.
  static func frame(_ model: String, tile: Int) -> UIImage? {
    guard (0..<16).contains(tile) else { return nil }
    let key = "duel-frame-\(model)-\(tile)" as NSString
    if let image = Cast.cache.object(forKey: key) { return image }
    guard let brand = Cast.brand(model), let sheet = UIImage(named: "duel-\(brand).webp")?.cgImage
    else { return nil }
    let w = sheet.width / 4
    let h = sheet.height / 4
    let rect = CGRect(x: tile % 4 * w, y: tile / 4 * h, width: w, height: h)
    guard let crop = sheet.cropping(to: rect) else { return nil }
    let image = UIImage(cgImage: crop)
    Cast.cache.setObject(image, forKey: key)
    return image
  }


  static func name(_ model: String) -> String {
    let key = Cast.brand(model) ?? ""
    return [
      "openai": "GPT", "zhipu": tr("智谱", "GLM"), "hunyuan": tr("混元四", "HY4"),
      "qwen": tr("千问", "Qwen"),
      "gemini": "Gemini", "deepseek": "DeepSeek", "mimo": "MiMo", "claude": "Claude",
      "grok": "Grok", "doubao": tr("豆包", "Doubao"),
      "kimi": "Kimi", "stepfun": tr("阶跃", "StepFun"), "nvidia": "NVIDIA", "minimax": "MiniMax",
      "meta": "Meta",
      "inkling": "Inkling", "solar": "Solar", "mistral": "Mistral", "cohere": "Cohere",
      "baichuan": "Baichuan", "yi": "Yi",
    ][key] ?? Hub.label(model)
  }
  static func title(_ model: String, seat: String, players: [String]) -> String {
    let brand = name(model)
    if players.filter({ name($0) == brand }).count < 2 { return brand }
    let label = Hub.shortName(model)
    return players.filter({ Hub.shortName($0) == label }).count > 1 ? "\(brand) · \(seat)" : label
  }
}

struct DuelLogo: View {
  let model: String
  var body: some View {
    if let brand = Cast.brand(model) {
      Artwork(name: "mark-" + brand, ext: "png")
    } else {
      Image(systemName: "cpu").resizable().scaledToFit()
    }
  }
}

// Each tile is a separate performance from the web rig, sampled by pack_duel_cast.cjs.
struct DuelPortrait: View {
  enum Mood: Int {
    case idle = 0
    case speaking = 4
    case attack = 8
    case clear, hit, block, win, loss, danger, thinking
  }
  let model: String
  let index: Int
  let mood: Mood
  var talking = false
  var active = true
  @Environment(\.accessibilityReduceMotion) private var reduce
  @Environment(\.scenePhase) private var phase
  private var actor: String {
    model == "local" ? ["deepseek", "grok", "openai", "gemini"][index % 4] : model
  }
  private func tile(_ time: Double) -> Int {
    guard active && !reduce else { return mood.rawValue }
    if talking && mood != .loss && mood != .hit && mood != .win {
      if Cast.publicNames[actor] != nil {
        let speech = [4, 6, 5, 4, 0, 4, 7, 6, 4, 5, 6, 4, 0, 0]
        return speech[Int(time * 12) % speech.count]
      }
      return [4, 5, 6, 7, 4, 6, 5, 0][Int(time * 9) % 8]
    }
    guard mood == .idle else { return mood.rawValue }
    let age = (time + Double(index) * 1.47).truncatingRemainder(dividingBy: 4.1)
    if Cast.publicNames[actor] != nil {
      // One frame down, one shut, two to open at 15 Hz.
      let blink = [2, 3, 2, 1]
      let frame = Int(age * 15)
      return frame < blink.count ? blink[frame] : 0
    }
    if age < 0.22 { return age > 0.058 && age < 0.16 ? 3 : 2 }
    return age < 2.5 ? 0 : 1
  }
  var body: some View {
    GeometryReader { geo in
      let h = max(0, min(geo.size.height, geo.size.width * 369 / 272))
      let w = h * 272 / 369
      let still = reduce || !active || phase != .active
      if let pose = DuelCast.frame(actor, tile: mood.rawValue) {
        // Only sample the sprite sheet for speech and blinks. Interpolate the
        // breathing transform independently, even while a pose is held.
        let hold = still || (mood != .idle && (!talking || [.loss, .hit, .win].contains(mood)))
        TimelineView(.animation(minimumInterval: 1 / 15.0, paused: hold)) { clock in
          let time = clock.date.timeIntervalSinceReferenceDate
          let n = tile(time)
          Image(uiImage: DuelCast.frame(actor, tile: n) ?? pose)
            .resizable().frame(width: w, height: h)
            .scaleEffect(x: index % 2 == 1 ? -1 : 1, y: 1)
            .transaction { $0.animation = nil }
        }.frame(width: w, height: h)
          .phaseAnimator(still ? [0.0] : [-1.0, 1.0]) { portrait, step in
            portrait.offset(y: h * 0.007 * step * (index.isMultiple(of: 2) ? 1 : -1))
          } animation: { _ in
            .easeInOut(duration: .pi / 2.1)
          }
          .position(x: geo.size.width / 2, y: geo.size.height - h / 2)
      } else {
        Portrait(model: model, pose: mood == .loss ? 5 : mood == .win ? 2 : 0)
          .frame(width: w, height: h).position(x: geo.size.width / 2, y: geo.size.height - h / 2)
      }
    }.allowsHitTesting(false).accessibilityHidden(true)
  }
}

// The guest API exposes timing and token counts. Do not request credentials or private text.
struct DuelCall: Identifiable {
  let id: Int
  let turn: Int
  let seat: String
  let seconds: Double?
  let tokens: Int?
  static func read(_ game: Game, match: Int, after: Int = 0) async throws -> [Self] {
    let response = try await MatchService.shared.read(game, "calls?id=\(match)&after=\(after)")
    return response["rows"].rows.map { row in
      Self(
        id: row["seq"].int, turn: row["turn"].int, seat: row["seat"].text,
        seconds: row["seconds"].exists ? row["seconds"].double : nil,
        tokens: row["reasoning_tokens"].exists ? row["reasoning_tokens"].int : nil)
    }
  }
  var duration: String { seconds.map { String(format: "%.2f s", $0) } ?? "" }
}

struct DuelLog: View {
  let game: Game
  let match: Int
  let model: String
  let seat: String
  let turn: Int
  let plan: String
  var loaded = [DuelCall]()
  let jump: (Int) -> Void
  @State private var rows = [DuelCall]()
  @State private var pending = true
  @State private var error = false
  @State private var retry = 0
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      List {
        if !plan.isEmpty { Section(tr("本回合行动", "Current action")) { Text(plan) } }
        if pending {
          ProgressView()
        } else if error {
          Button(tr("记录加载失败，重试", "Unable to load. Retry")) { retry += 1 }
        } else if rows.isEmpty {
          Text(tr("暂无公开记录", "No public records"))
        } else {
          Section(tr("思考记录", "History")) {
            ForEach(rows) { row in
              Button {
                dismiss()
                jump(row.turn)
              } label: {
                HStack {
                  Text(tr("回合 \(row.turn)", "Round \(row.turn)")).font(.headline).foregroundStyle(
                    .primary)
                  Spacer()
                  if let n = row.tokens { Text("\(n) tok").foregroundStyle(Color(rgb: 0x99c7ff)) }
                  Text(row.duration).monospacedDigit().foregroundStyle(.secondary)
                  Image(systemName: "play.circle")
                }.contentShape(Rectangle())
              }.accessibilityIdentifier("duel-turn-\(row.turn)")
            }
          }
        }
      }
      .arenaSwipeBack { dismiss() }
      .navigationTitle(DuelCast.name(model) + " · " + Hub.shortName(model))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(tr("完成", "Done")) { dismiss() } }
      .task(id: retry) {
        pending = true
        error = false
        do {
          let all = loaded.isEmpty ? try await DuelCall.read(game, match: match) : loaded
          rows = Array(
            all.filter {
              $0.seat == seat && $0.turn > 0 && $0.turn <= turn
            }.reversed())
        } catch { self.error = true }
        pending = false
      }
    }.preferredColorScheme(.dark).tint(Color(rgb: 0x93c5fd))
  }
}
