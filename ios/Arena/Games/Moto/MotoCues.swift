import Foundation

struct MotoCue {
  let sound: String
  var side: Double = 0
  var time: Double = 0
  var seat = ""
  var other = ""

  static func timeline(_ events: [Field], dt: Double) -> [Self] {
    let weapons = [
      "bat": "bat", "chain": "chain", "ram": "dent", "jab": "fabric", "grab": "fabric",
      "pan": "clang", "wrench": "clang", "cone": "bump", "mallet": "squeak", "glove": "spring",
      "fish": "slap", "plunger": "pop", "chair": "dent", "broom": "fabric", "fan": "slap",
      "elbow": "block",
    ]
    var result: [Self] = []
    for e in events {
      let t = e["contact"].exists ? e["contact"].double : e["t"].double
      let move = e["move"].text
      func add(_ sound: String, at stamp: Double? = nil) {
        result.append(
          Self(
            sound: sound, side: e["side"].double, time: max(0, stamp ?? t),
            seat: e["seat"].text, other: e["other"].text))
      }
      switch e["kind"].text {
      case "attack": add("air", at: t - dt - 0.092)
      case "kick": add(weapons[move] ?? "kick")
      case "rail", "barrier": add("rail")
      case "traffic", "pileup": add("crash")
      case "block", "bump": add(e["kind"].text)
      case "shoulder": add("scrub")
      case "brace": add("boot")
      case "fall":
        add("dent")
        add("fabric", at: t + e["land"].double)
        if e["end"].double > t {
          add("lift", at: e["end"].double - 0.55)
          add("start", at: e["end"].double)
        }
      case "drop": add("air", at: t - 0.12)
      case "steal": add("chain", at: t + 0.045)
      case "spin": add(move == "banana" ? "squeak" : "spray")
      case "tip": add("crash", at: t + 0.9)
      case "spill": add("bump", at: t + 0.3)
      case "scatter": add(e["cargo"].text == "drum" ? "dent" : "pop")
      case "pit": add("shift")
      case "finish": add("fans", at: e["time"].exists ? e["time"].double : t)
      default: break
      }
    }
    return result.sorted { $0.time < $1.time }
  }
}
