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
      let edgeLabel = (left ? ["left", "top", "right", "bottom"] : ["right", "bottom", "left", "top"])[side]
      let name = (left ? "Left " : "Right ") + (noun == "翼" ? "wing" : "HQ")
      return tr((left ? "左" : "右") + noun + (side == 0 ? "" : "（图\(edge)）"),
        name + (side == 0 ? "" : " (\(edgeLabel))"))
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
      let lanes = [tr("左翼", "Left wing"), tr("中路", "Center"), tr("右翼", "Right wing")]
      if groups[0].count > groups[1].count {
        let count = groups[0].count
        title = (wing(first) == 0 ? lanes[1] : flank(first, "翼")) + tr(" · \(count) 枚强子", " · \(count) officers")
      } else if groups[0].count == 1 {
        title = tr("三路分兵", "All three lanes")
      } else {
        let split = lanes.indices.filter { j in mobile.contains { wing($0) + 1 == j } }.map { lanes[$0] }
        title = split.joined(separator: tr("、", " & ")) + tr("各两枚", " · 2 each")
      }
      if let fixed = officers.first(where: { !mobile.contains($0) }) {
        detail = gameText(ranks[fixed]) + tr("进了大本营，无法出击。", " is stuck in HQ and cannot move.")
      } else if wing(commander) == wing(general) {
        let lane = lanes[wing(commander) + 1]
        detail = tr("司令、军长同守\(lane)，能接力压进，也要提防炸弹换子。",
          "The Commander and General can push together through the \(lane.lowercased()). Watch for bombs.")
      } else if commander < 5 || general < 5 {
        let rank = gameText(commander < 5 ? "司令" : "军长")
        detail = tr("\(rank)顶在首排，能抢先夺路，也更容易被试出身份。",
          "The \(rank) can take a route early from the front row, but risks revealing its rank.")
      } else if commander >= 15 && general >= 15 {
        detail = tr("司令和军长都留在后半阵，方便反击，但前线支援较慢。",
          "The Commander and General stay back for a counterattack. Frontline support will be slower.")
      } else if wing(commander) * wing(general) == -1 {
        detail = tr("司令、军长分守两翼，可以同时牵制两边，中路要防穿插。",
          "The Commander and General cover opposite wings. Watch for a push through the center.")
      } else {
        let rank = gameText(wing(commander) == 0 ? "司令" : "军长")
        detail = tr("\(rank)居中接应，另一翼可以主动出击。",
          "The \(rank) supports the center, freeing a wing to attack.")
      }
    } else {
      let mines = ranks.indices.filter { ranks[$0] == "地雷" }
      marks = Set((mines + [flag]).map { $0 + offset })
      let adjacent = [flag - 5, flag - 1, flag + 1]
      let directions = adjacent.indices.filter { mines.contains(adjacent[$0]) }
      let guards = [tr("外围设雷", "Outer mines"), tr("单雷护旗", "1 mine"),
        tr("双雷护旗", "2 mines"), tr("三面封旗", "3 mines")]
      title = flank(flag, "营") + " · " + guards[directions.count]
      let sides = [tr("正前", "front"), tr("左侧", "left"), tr("右侧", "right")]
      let locations = directions.map { sides[$0] }.joined(separator: tr("和", " and "))
      let guardText = tr("\(locations)有雷，", "Mines guard the \(locations). ")
      if directions.count == 3 {
        detail = tr("旗前和两侧全有雷，攻旗要先排雷，也限制了己方回防。",
          "Mines block all three approaches to the flag. They also slow down reinforcements.")
      } else if directions.isEmpty {
        detail = tr("三雷封外围，旗旁没有贴身雷。敌军绕过后，要靠活子护旗。",
          "All three mines guard the perimeter. Mobile pieces must defend the flag if enemies slip through.")
      } else if !directions.contains(0) {
        detail = guardText + tr("旗前没有雷，得靠活子挡住正面突击。",
          "Mobile pieces must block a frontal assault.")
      } else if mines.contains(20) || mines.contains(24) {
        let flank = mines.contains(20) && mines.contains(24) ? tr("两翼", "both wings") :
          mines.contains(20) ? tr("左路", "the left") : tr("右路", "the right")
        detail = guardText + tr("\(flank)铁路口也埋了雷，防绕后。",
          "Mines also block the rail approach on \(flank).")
      } else {
        let gap = directions.count == 1 ? tr("两侧", "both sides") : directions.contains(2) ? sides[1] : sides[2]
        detail = guardText + tr("\(gap)留给活子回防，也可能被绕开。",
          "Reinforcements and enemies can enter from " + (directions.count == 1 ? gap : "the " + gap) + ".")
      }

    }
  }
}

struct FlagCommander: View {
  let s: Spectator
  let seat: String
  let grid: FlagGrid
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
    let reacting = stage.landed && !stage.complete && plan == nil
    let reaction = reacting ? stage.move?.reaction(for: seat) : nil
    let mood: DuelPortrait.Mood =
      won ? .win : !alive ? .loss : reaction ?? (active ? .thinking : .idle)
    let portrait = s.illustration(seat)
    let model = s.practice
      ? (seat == "A" ? tr("你", "You") : Cast.publicNames[portrait] ?? FlagMap.names[seat] ?? seat)
      : (s.archive == nil ? Hub.shortName(s.model(seat)) : s.name(seat))
    let army = FlagMap.names[seat] ?? seat
    let status =
      !alive
      ? tr("出局", "Out")
      : player["revealed"].flag ? tr("亮旗", "Revealed")
        : player["flags"].int > 0 ? tr("夺旗 ×", "Flags ×") + String(player["flags"].int) : ""
    let info = plan ?? tr("余子 \(player["count"].int)   战果 \(player["score"].int)",
      "\(player["count"].int) left   \(player["score"].int) pts")
    let tall = grid.file > 1
    let d = grid.size.width * (tall ? 0.93 : 1)
    Button(action: choose) {
      VStack(spacing: 0) {
        StagePortrait(model: portrait, index: s.seats.firstIndex(of: seat) ?? 0,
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
        Text(model).font(.system(size: d * (tall ? 0.029 : 0.026), weight: .bold)).foregroundStyle(
          active ? Color(rgb: 0x1f3462) : Color.white
        )
        .lineLimit(1).minimumScaleFactor(0.68).padding(.horizontal, d * 0.012)
        .frame(minWidth: d * 0.16, maxWidth: d * (tall ? 0.24 : 0.267), minHeight: d * (tall ? 0.049 : 0.043))
        .background(active ? Color.sand : Color(rgb: 0x162a63), in: Capsule())
        .overlay(Capsule().stroke(picked ? .white : tint, lineWidth: picked ? 2 : 1))
        Text(info).font(.system(size: d * (tall ? 0.025 : 0.022), weight: .medium))
          .foregroundStyle(Color(rgb: 0xd9e8ff))
          .lineLimit(1).minimumScaleFactor(0.74).padding(.top, 2)
      }
      .frame(width: d * (tall ? 0.26 : 0.292))
      .overlay(alignment: seat == "B" || seat == "A" ? .leading : .trailing) {
        Text(FlagText.pennant(army)).font(
          .system(size: d * 0.025, weight: .heavy)
        )
        .foregroundStyle(.white)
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
      .position(grid.corner(left: left, top: top))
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
