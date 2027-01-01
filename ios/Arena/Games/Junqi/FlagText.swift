import Foundation

// Protocol values (including ranks, commands and event outcomes) stay in Simplified
// Chinese. Translate only when rendering a board, a hint or an event.
enum FlagText {
  static var general: String { tr("军长 1.5", "General 1.5") }

  static func policyLabel(_ effort: String) -> String? {
    switch effort {
    case "军长1.5": general
    case "军长1.4": tr("军长 1.4", "General 1.4")
    case "军长1.3": tr("军长 1.3", "General 1.3")
    case "军长1.2": tr("军长 1.2", "General 1.2")
    case "军长1.0": tr("军长 1.0", "General 1.0")
    default: nil
    }
  }

  static let symbols = [
    "司令": "C", "军长": "G", "师长": "D", "旅长": "B", "团长": "R", "营长": "Bn",
    "连长": "Co", "排长": "P", "工兵": "E", "炸弹": "X", "地雷": "M", "旗": "F",
  ]

  static func tile(_ rank: String) -> String {
    tr(rank == "旗" ? "军旗" : rank, symbols[rank] ?? "?")
  }

  static func pennant(_ army: String) -> String {
    ArenaLanguage.isEnglish ? String(army.prefix(1)) : army.map(String.init).joined(separator: "\n")
  }

  static func selection(_ rank: String) -> String {
    tr("已选 " + rank + "，点选交换位置", gameText(rank) + " selected · Tap another piece to swap")
  }

  static func turn(_ seat: String, opening: Bool = false) -> String {
    let army = FlagMap.names[seat] ?? gameText("四军")
    return army + (opening ? tr("先行", " moves first") : tr("行棋", " to move"))
  }

  static func outcome(_ raw: String) -> String {
    switch raw {
    case "行军": tr(raw, "Move")
    case "入营": tr(raw, "In camp")
    case "攻克": tr(raw, "Capture")
    case "失利": tr(raw, "Repelled")
    case "同归于尽": tr(raw, "Both lost")
    case "爆炸": tr(raw, "Blast")
    case "触雷": tr(raw, "Mine hit")
    case "排雷": tr(raw, "Defused")
    case "夺旗": tr(raw, "Flag taken")
    case "投降": tr(raw, "Surrender")
    default: gameText(raw)
    }
  }

  static func loss(_ seat: String, _ reason: String) -> String {
    let army = FlagMap.names[seat] ?? seat
    let suffix = switch reason {
    case "军旗被夺": tr(reason, " lost its flag")
    case "无棋可走": tr(reason, " has no moves")
    case "投降": tr(reason, " surrendered")
    case "联军认负": tr(reason, " conceded")
    case "亮旗": tr(reason, " flag revealed")
    default: tr("出局", " out")
    }
    return army + suffix
  }

  static func result(_ raw: String) -> String {
    raw.components(separatedBy: " · ").map { part in
      switch part {
      case "南北联军胜": return tr(part, "North & South win")
      case "东西联军胜": return tr(part, "East & West win")
      case "连续 70 步未交战": return tr(part, "70 moves without combat")
      case "达到步数上限": return tr(part, "Move limit reached")
      default:
        if part.hasSuffix("军投降") {
          return gameText(String(part.dropLast(2))) + tr("投降", " surrendered")
        }
        return gameText(part)
      }
    }.joined(separator: " · ")
  }

  static func pause(_ raw: String) -> String {
    guard !raw.isEmpty else { return tr("已暂停", "Paused") }
    guard ArenaLanguage.isEnglish else { return gameText(raw) }
    return raw.components(separatedBy: "；").map { item in
      let side = String(item.prefix(2))
      guard ["南军", "西军", "北军", "东军"].contains(side) else { return gameText(item) }
      let detail = String(item.dropFirst(2))
      let retry = "，请重试布阵"
      let key = detail.hasSuffix(retry) ? String(detail.dropLast(retry.count)) : detail
      let reason = switch key {
      case "军长1.5 暂不可用，棋局已保留": "General 1.5 is unavailable. Your game was saved."
      case "军长1.4 暂不可用，棋局已保留": "General 1.4 is unavailable. Your game was saved."
      case "军长1.3 暂不可用，棋局已保留": "General 1.3 is unavailable. Your game was saved."
      case "军长1.2 暂不可用，棋局已保留": "General 1.2 is unavailable. Your game was saved."
      case "军长1.0 暂不可用，棋局已保留": "General 1.0 is unavailable. Your game was saved."
      case "模型鉴权失败，请检查密钥或访问权限", "模型鉴权失败": "Model access denied"
      case "模型额度不足，请检查余额", "模型额度不足": "Model quota exhausted"
      case "模型配置无效，请检查模型和接口设置", "模型配置无效": "Invalid model configuration"
      case "模型已停用，请重新启用": "Model disabled"
      case "未能完成决策，已暂停。恢复后由原模型重试": "Move failed. Resume to retry with the same model."
      case "阵型或换位不合法": "Invalid formation"
      case "模型未返回阵型": "No formation returned"
      case "输出超限，未返回阵型": "Formation exceeded the output limit"
      case "布阵回复被拦截": "Formation blocked"
      case "请求被限流": "Rate limit reached"
      case "模型服务暂不可用": "Model temporarily unavailable"
      case "布阵失败": "Deployment failed"
      default: gameText(key)
      }
      return gameText(side) + " · " + reason + (detail.hasSuffix(retry) ? ". Retry deployment." : "")
    }.joined(separator: " / ")
  }

  static func formation(_ name: String) -> String {
    switch name {
    case "双翼出击": tr(name, "Attack both wings")
    case "中线强攻": tr(name, "Force the center")
    case "纵深防守": tr(name, "Defense in depth")
    case "侧翼突袭": tr(name, "Flank attack")
    case "左翼接力": tr(name, "Left flank support")
    case "中线牵制": tr(name, "Hold the center")
    case "双线伏击": tr(name, "Double ambush")
    case "中央突击": tr(name, "Center strike")
    default: gameText(name)
    }
  }
}
