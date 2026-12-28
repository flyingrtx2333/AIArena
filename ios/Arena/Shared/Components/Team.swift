import UIKit

enum Team {
  static func color(_ seat: String) -> UIColor {
    switch seat {
    case "A": return UIColor(red: 0.16, green: 0.80, blue: 1, alpha: 1)
    case "B": return UIColor(red: 1, green: 0.34, blue: 0.40, alpha: 1)
    case "C": return UIColor(red: 0.79, green: 0.57, blue: 1, alpha: 1)
    default: return UIColor(red: 0.25, green: 0.94, blue: 0.65, alpha: 1)
    }
  }
}
