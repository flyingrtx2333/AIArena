import SwiftUI

struct FlagPlan {
  let title: String
  let detail: String
  let marks: Set<Int>

  init?(_ board: [String], seat: String, force: Bool) {
    guard let side = ["A", "B", "C", "D"].firstIndex(of: seat), board.count == 129 else {
      return nil
    }
    let offset = 30 * side
    let ranks = board[offset..<offset + 30].map { String($0.dropFirst()) }
    guard let flag = ranks.firstIndex(of: "旗"), !ranks.contains("?") else { return nil }
    func wing(_ i: Int) -> Int { (i % 5 - 2).signum() }
    func flank(_ i: Int, _ noun: String) -> String {
      let left = wing(i) < 0
      let edge = (left ? ["左", "上", "右", "下"] : ["右", "下", "左", "上"])[side]
      return (left ? "左" : "右") + noun + (side == 0 ? "" : "（图\(edge)）")
    }
    if force {
      let officers = ranks.indices.filter { ["司令", "军长", "师长"].contains(ranks[$0]) }
      marks = Set(officers.map { $0 + offset })
      let mobile = officers.filter { $0 != 26 && $0 != 28 }
      let groups = (-1...1).map { side in mobile.filter { wing($0) == side } }.sorted {
        $0.count > $1.count
      }
      guard let first = groups.first?.first, let commander = ranks.firstIndex(of: "司令"),
        let general = ranks.firstIndex(of: "军长")
      else { return nil }
      let lanes = ["左翼", "中路", "右翼"]
      if groups[0].count > groups[1].count {
        title = (wing(first) == 0 ? "中路" : flank(first, "翼")) + " · \(groups[0].count) 枚强子"
      } else {
        title =
          groups[0].count == 1
          ? "三路分兵"
          : lanes.indices.filter { j in mobile.contains { wing($0) + 1 == j } }.map { lanes[$0] }
            .joined(separator: "、") + "各两枚"
      }
      if let fixed = officers.first(where: { !mobile.contains($0) }) {
        detail = ranks[fixed] + "进了大本营，无法出击。"
      } else if wing(commander) == wing(general) {
        detail = "司令、军长同守" + lanes[wing(commander) + 1] + "，能接力压进，也要提防炸弹换子。"
      } else if commander < 5 || general < 5 {
        detail = (commander < 5 ? "司令" : "军长") + "顶在首排，能抢先夺路，也更容易被试出身份。"
      } else if commander >= 15 && general >= 15 {
        detail = "司令和军长都留在后半阵，方便反击，但前线支援较慢。"
      } else if wing(commander) * wing(general) == -1 {
        detail = "司令、军长分守两翼，可以同时牵制两边，中路要防穿插。"
      } else {
        detail = (wing(commander) == 0 ? "司令" : "军长") + "居中接应，另一翼可以主动出击。"
      }
    } else {
      let mines = ranks.indices.filter { ranks[$0] == "地雷" }
      marks = Set((mines + [flag]).map { $0 + offset })
      let directions = zip([flag - 5, flag - 1, flag + 1], ["正前", "左侧", "右侧"]).compactMap {
        mines.contains($0.0) ? $0.1 : nil
      }
      title = flank(flag, "营") + " · " + ["外围设雷", "单雷护旗", "双雷护旗", "三面封旗"][directions.count]
      let guardText = directions.joined(separator: "和") + "有雷，"
      if directions.count == 3 {
        detail = "旗前和两侧全有雷，攻旗要先排雷，也限制了己方回防。"
      } else if directions.isEmpty {
        detail = "三雷封外围，旗旁没有贴身雷。敌军绕过后，要靠活子护旗。"
      } else if !directions.contains("正前") {
        detail = guardText + "旗前没有雷，得靠活子挡住正面突击。"
      } else if mines.contains(20) || mines.contains(24) {
        let flank =
          mines.contains(20) && mines.contains(24) ? "两翼" : mines.contains(20) ? "左路" : "右路"
        detail = guardText + flank + "铁路口也埋了雷，防绕后。"
      } else {
        detail =
          guardText + (directions.count == 1 ? "两侧" : directions.contains("右侧") ? "左侧" : "右侧")
          + "留给活子回防，也可能被绕开。"
      }
    }
  }
}

struct FlagCommander: View {
  let s: Spectator
  let seat: String
  let size: CGFloat
  let plan: String?
  let choose: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduce

  var body: some View {
    let stage = s.flagsStage
    let state = plan == nil ? stage.state : stage.opening
    let player = state["players"][seat]
    let active = plan == nil && state["active"].text == seat && !s.setup
    let alive = player["alive"].flag
    let won = state["winner"].text.split(separator: ",").contains(Substring(seat))
    let paint = ArmyPaint(seat)
    let tint = Color(rgb: paint.tint)
    let picked = stage.viewer == seat && !s.practice
    let left = seat == "B" || seat == "C"
    let top = seat == "C" || seat == "D"
    let event = state["log"][0]
    let attacking = event["seat"].text == seat
    let reacting = stage.landed && !stage.complete && plan == nil
    let hurt =
      (attacking || event["enemy"].text == seat)
      && (event["outcome"].text == "同归于尽"
        || (attacking ? event["outcome"].text == "失利" : event["outcome"].text != "失利"))
    let mood: DuelPortrait.Mood =
      won ? .win : !alive ? .loss : reacting && hurt ? .hit : reacting && attacking ? .attack
        : active ? .thinking : .idle
    let model = s.practice ? (seat == "A" ? "你" : "本地电脑") : Hub.shortName(s.model(seat))
    let army = FlagMap.names[seat] ?? seat
    let status =
      !alive
      ? "出局"
      : player["revealed"].flag ? "亮旗" : player["flags"].int > 0 ? "夺旗 ×\(player["flags"].int)" : ""
    let info = plan ?? "余子 \(player["count"].int)   战果 \(player["score"].int)"
    let d = size
    Button(action: choose) {
      VStack(spacing: 0) {
        StagePortrait(model: s.model(seat), index: s.seats.firstIndex(of: seat) ?? 0,
          cue: StageCue(mood: mood, turn: state["turn"].int, flipped: !left),
          playing: s.playing || s.practice, speed: s.speed)
          .frame(width: d * 0.195, height: d * 0.211)
          .opacity(alive ? 1 : 0.4)
          .background(
            RadialGradient(
              colors: [tint.opacity(active || picked ? 0.88 : 0.39), .clear], center: .center,
              startRadius: 1, endRadius: d * 0.139
            ).frame(width: d * 0.29, height: d * 0.27)
          )
          .scaleEffect(active && !reduce ? 1.055 : 1, anchor: .bottom)
          .animation(reduce ? nil : .easeInOut(duration: 0.18), value: active)
          .overlay(alignment: .bottom) {
            if !status.isEmpty {
              Text(status).font(.system(size: d * 0.024, weight: .black))
                .foregroundStyle(alive ? .black : .white).padding(.horizontal, 5)
                .background(alive ? Color.sand : Color.black, in: Capsule())
            }
          }
        Text(model).font(.system(size: d * 0.026, weight: .bold)).foregroundStyle(
          active ? Color(rgb: 0x1f3462) : Color.white
        )
        .lineLimit(1).minimumScaleFactor(0.68).padding(.horizontal, d * 0.012)
        .frame(minWidth: d * 0.16, maxWidth: d * 0.267, minHeight: d * 0.043)
        .background(active ? Color.sand : Color(rgb: 0x162a63), in: Capsule())
        .overlay(Capsule().stroke(picked ? .white : tint, lineWidth: picked ? 2 : 1))
        Text(info).font(.system(size: d * 0.022, weight: .medium)).lineLimit(1).minimumScaleFactor(
          0.74
        ).padding(.top, 2)
      }
      .frame(width: d * 0.292)
      .overlay(alignment: seat == "B" || seat == "A" ? .leading : .trailing) {
        Text(army.map(String.init).joined(separator: "\n")).font(
          .system(size: d * 0.025, weight: .heavy)
        )
        .multilineTextAlignment(.center).padding(.bottom, d * 0.01).frame(
          width: d * 0.04, height: d * 0.097
        )
        .background(
          LinearGradient(
            colors: [Color(rgb: paint.base), Color(rgb: paint.edge)], startPoint: .top,
            endPoint: .bottom)
        )
        .overlay(alignment: .top) { Rectangle().fill(tint).frame(height: 1.5) }
        .clipShape(Pennant()).offset(y: -d * 0.056)
      }
      .contentShape(Rectangle())
    }.accessibilityLabel(army + " · " + model + " · " + info + " " + status)
      .accessibilityIdentifier("flags-army-" + seat)
      .position(x: d * (left ? 0.17 : 0.83), y: d * (top ? 0.164 : 0.825))
  }

  struct Pennant: Shape {
    func path(in r: CGRect) -> Path {
      Path { p in
        p.addLines([
          .zero, CGPoint(x: r.maxX, y: 0), CGPoint(x: r.maxX, y: r.maxY),
          CGPoint(x: r.midX, y: r.height * 0.88), CGPoint(x: 0, y: r.maxY),
        ])
        p.closeSubpath()
      }
    }
  }
}
