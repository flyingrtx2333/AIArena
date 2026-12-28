import SwiftUI

enum Cast {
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
    guard let brand = brand(model), (0..<6).contains(pose) else { return nil }
    let key = "\(brand)-\(pose)" as NSString
    if let image = cache.object(forKey: key) { return image }
    guard let path = Bundle.main.path(forResource: brand, ofType: "webp"),
      let sheet = UIImage(contentsOfFile: path)?.cgImage
    else { return nil }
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
