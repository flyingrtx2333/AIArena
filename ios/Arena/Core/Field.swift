import Foundation

// The public frame APIs have different state and event shapes.
struct Field {
  private let value: Any?
  init(_ value: Any? = nil) { self.value = value }
  var exists: Bool { value != nil && !(value is NSNull) }
  var strings: [String] { value as? [String] ?? [] }
  var numbers: [Int] { value as? [Int] ?? [] }
  var keys: [String] { (value as? [String: Any])?.keys.sorted() ?? [] }
  var rows: [Self] { (value as? [Any])?.map { Field($0) } ?? [] }
  var text: String { value as? String ?? "" }
  var int: Int { (value as? NSNumber)?.intValue ?? 0 }
  var double: Double { (value as? NSNumber)?.doubleValue ?? 0 }
  var flag: Bool { value as? Bool ?? false }
  subscript(key: String) -> Self { Field((value as? [String: Any])?[key]) }
  subscript(i: Int) -> Self {
    guard let a = value as? [Any], a.indices.contains(i) else { return Field() }
    return Field(a[i])
  }
  static func load(_ name: String) -> Self {
    guard let url = Bundle.main.url(forResource: name, withExtension: "json"),
      let data = try? Data(contentsOf: url)
    else { return Field() }
    return Field(try? JSONSerialization.jsonObject(with: data))
  }
}
