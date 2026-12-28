import Foundation

func tr(_ chinese: String, _ english: String) -> String {
  Locale.preferredLanguages.first?.hasPrefix("zh") == true ? chinese : english
}
