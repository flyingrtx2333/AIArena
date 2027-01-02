import SwiftUI

enum Cast {
  // Public room identities have independent face and performance assets.
  private static let originals = [
    "xiaoyu": "小雨", "xiaobai": "小白", "tangli": "棠梨", "qingshan": "青山",
    "aliya": "阿梨", "wutong": "梧桐", "nanxing": "南星", "moli": "茉莉",
    "shian": "时安", "zhixia": "知夏", "mingchuan": "明川", "yuelan": "月岚",
  ]
  static let publicNames = Dictionary(uniqueKeysWithValues: originals.map { key, name in
    (key, tr(name, key.capitalized))
  })

  // Model IDs still drive labels, badges, playback and results. Only the
  // artwork uses this casting. Never use it to rewrite a member's avatar.
  static let lineup = [
    "xiaoyu", "tangli", "xiaobai", "qingshan", "zhixia", "yuelan",
    "shian", "wutong", "moli", "nanxing", "aliya", "mingchuan",
  ]
  private static let roles = [
    "deepseek": "xiaoyu", "claude": "tangli", "qwen": "xiaobai", "hunyuan": "qingshan",
    "gemini": "zhixia", "openai": "yuelan", "kimi": "shian", "zhipu": "wutong",
    "doubao": "moli", "grok": "nanxing", "minimax": "aliya", "nvidia": "mingchuan",
    "baichuan": "moli", "mimo": "tangli", "meta": "qingshan", "stepfun": "nanxing",
    "mistral": "xiaoyu", "cohere": "shian", "solar": "mingchuan", "inkling": "xiaobai",
  ]

  static func artwork(_ model: String) -> String {
    if originals[model] != nil || model == "unassigned" || model.hasPrefix("custom-") { return model }
    return roles[model] ?? roles[brand(model) ?? ""] ?? lineup[0]
  }

  // A single table can have multiple models of the same family. Reserve
  // explicit characters first and give each other seat a distinct portrait.
  static func artwork(for players: [String]) -> [String] {
    var taken = Set(players.filter { originals[$0] != nil })
    return players.map { model in
      let preferred = artwork(model)
      guard originals[model] == nil, originals[preferred] != nil else { return preferred }
      let actor = taken.contains(preferred) ? lineup.first { !taken.contains($0) } ?? preferred : preferred
      taken.insert(actor)
      return actor
    }
  }

  static func roomName(_ seat: Field) -> String {
    let name = seat["name"].text
    if seat["reserved"].flag { return tr("待加入", "Invited") }
    if seat["human"].flag { return name }
    if seat["avatar"].text == "unassigned" { return tr("待选形象", "Open") }
    let id = seat["avatar"].text.isEmpty ? seat["model"].text : seat["avatar"].text
    guard let original = originals[id], let localized = publicNames[id], name.hasPrefix(original)
    else { return gameText(name) }
    let number = name.dropFirst(original.count)
    return number.isEmpty ? localized : localized + " " + number
  }

  private static let types = [
    "gpt": "openai", "deepseek": "deepseek", "glm": "zhipu", "gemini": "gemini",
    "doubao": "doubao", "hunyuan": "hunyuan", "nvidia": "nvidia",
    "openai": "openai", "hy4": "hunyuan", "nemotron": "nvidia", "kimi": "kimi", "grok": "grok",
    "claude": "claude", "qwen": "qwen", "minimax": "minimax", "mistral": "mistral",
    "stepfun": "stepfun", "meta": "meta", "llama": "meta", "cohere": "cohere", "baichuan": "baichuan",
    "zhipu": "zhipu",
  ]
  static let cache = NSCache<NSString, UIImage>()
  static func brand(_ model: String) -> String? {
    if publicNames[model] != nil { return model }
    // Provider names can contain a different brand from the selected model.
    let id = Hub.shortName(model).lowercased()
    if Hub.isMiMo(id) { return "mimo" }
    if id.contains("inkling"),
      id.range(of: #"^(?:thinking[-_ ]?machines[-_ ]?)?inkling(?:[-_. ]|$)"#, options: .regularExpression) != nil
    { return "inkling" }
    if id.contains("solar"),
      id.range(of: #"^(?:upstage[-_ ]?)?solar(?:[-_. ]|$)"#, options: .regularExpression) != nil
    { return "solar" }
    if id.contains("muse"),
      id.range(of: #"^(?:meta[-_ ]?)?muse(?:[-_. ]|$)"#, options: .regularExpression) != nil
    { return "meta" }
    return types[id] ?? types.first(where: { id.contains($0.key) })?.value
  }

  static func portrait(_ model: String, _ pose: Int) -> UIImage? {
    if model == "unassigned" { return UIImage(named: "Mark") }
    guard let brand = brand(model), (0..<6).contains(pose) else { return nil }
    let isPublic = publicNames[brand] != nil
    let key = "\(brand)-\(pose)" as NSString
    if let image = cache.object(forKey: key) { return image }
    if isPublic && pose != 0, let sheet = UIImage(named: "duel-\(brand).webp")?.cgImage {
      let tile = [0, 15, 12, 8, 10, 13][pose]
      let w = sheet.width / 4, h = sheet.height / 4
      if let crop = sheet.cropping(to: CGRect(x: tile % 4 * w, y: tile / 4 * h, width: w, height: h)) {
        let image = UIImage(cgImage: crop)
        cache.setObject(image, forKey: key)
        return image
      }
    }
    guard let path = Bundle.main.path(forResource: brand, ofType: "webp"),
      let sheet = UIImage(contentsOfFile: path)?.cgImage
    else { return nil }
    if isPublic {
      let image = UIImage(cgImage: sheet)
      cache.setObject(image, forKey: key)
      return image
    }
    let w = sheet.width / 3
    let h = sheet.height / 2
    let rect = CGRect(x: (pose % 3) * w + 8, y: (pose / 3) * h + 4, width: w - 16, height: h - 8)
    guard let tile = sheet.cropping(to: rect) else { return nil }
    let image = UIImage(cgImage: tile)
    cache.setObject(image, forKey: key)
    return image
  }
}

struct Portrait: View {
  let model: String
  var pose = 0
  var flip = false
  var body: some View {
    if let image = Cast.portrait(model, pose) {
      Image(uiImage: image).resizable().scaledToFit().scaleEffect(x: flip ? -1 : 1, y: 1)
    } else {
      Image(systemName: "cpu.fill").resizable().scaledToFit().padding(9).foregroundStyle(.white)
    }
  }
}

struct Face: View {
  let match: Match
  let seat: String
  var size: CGFloat = 44
  var pose = 0
  var body: some View {
    Portrait(model: match.model(seat), pose: pose)
      .frame(width: size * 1.08, height: size * 1.62)
      .offset(y: size * 0.32)
      .frame(width: size, height: size)
      .background(Color.seat(seat).opacity(0.23))
      .clipShape(Circle())
      .overlay(Circle().stroke(Color.seat(seat).opacity(0.7), lineWidth: 1.5))
  }
}
