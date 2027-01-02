import SwiftUI

struct BlockActions: View {
  let s: Spectator
  let history: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var calls = [DuelCall]()

  static func placement(_ action: Field) -> String {
    let piece = action["piece"].text
    let rot = action["rot"].int
    let offsets = BlockDrop.rotations[piece][rot].rows.compactMap { $0.numbers.first }
    guard let left = offsets.min() else { return "" }
    let col = action["x"].int + left + 1
    let lines = action["lines"].int
    let move = tr("第 \(col) 列 · 旋转 \(rot * 90)°", "Column \(col) · \(rot * 90)°")
    return piece + "  " + move + (lines > 0 ? tr(" · 消 \(lines) 行", " · Cleared \(lines)") : "")
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 16) {
          ForEach(s.seats, id: \.self) { seat in
            let model = s.model(seat)
            let player = s.state["players"][seat]
            let call = calls.last { $0.seat == seat && $0.turn == s.position }
            VStack(alignment: .leading, spacing: 9) {
              HStack {
                DuelLogo(model: model).frame(width: 22, height: 22)
                Text(Hub.shortName(model)).font(.headline).lineLimit(1).minimumScaleFactor(0.65)
                Spacer()
                if let call { Text(call.duration).foregroundStyle(.secondary).monospacedDigit() }
                Button {
                  history(seat)
                } label: {
                  Image(systemName: "text.bubble").frame(width: 36, height: 34).background(
                    .white.opacity(0.07), in: RoundedRectangle(cornerRadius: 8)).arenaTarget()
                }.accessibilityIdentifier("action-log-" + seat).accessibilityLabel(
                  tr("思考记录", "History"))
              }
              if let n = call?.tokens {
                Text(tr("思考 · \(n) tok", "Thinking · \(n) tok")).font(.caption.monospaced())
                  .foregroundStyle(Color(rgb: 0xc4b5fd)).padding(.horizontal, 8).padding(
                    .vertical, 3
                  ).background(.purple.opacity(0.16), in: Capsule())
              }
              if player["last_action"].exists {
                HStack {
                  Text(Self.placement(player["last_action"])).accessibilityIdentifier(
                    "placement-" + seat)
                  if player["garbage_pending"].int > 0 {
                    Text(tr("待压", "Incoming") + " +\(player["garbage_pending"].int)")
                      .foregroundStyle(.orange)
                  }
                }.foregroundStyle(.secondary)
              }
              if !player["plan"].text.isEmpty {
                Text(gameText(player["plan"].text))
              }
            }.padding(14).arenaSurface()
          }
        }.padding(.horizontal, 18).padding(.vertical, 10).font(.subheadline)
      }
      .background(Color.ink.ignoresSafeArea())
      .arenaSwipeBack { dismiss() }
      .navigationTitle(tr("AI 思考", "AI decisions"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(tr("完成", "Done")) { dismiss() } }
      .task(id: s.match?.id) {
        guard let match = s.match else { return }
        calls = (try? await DuelCall.read(.tetris, match: match.id)) ?? []
      }
    }.preferredColorScheme(.dark)
  }
}

struct BlockRules: View {
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          Text(
            tr(
              "每回合所有选手落下相同的方块。无法落子或被干扰行顶出棋盘即淘汰。",
              "Players get the same piece each round. A blocked spawn or an overflow eliminates the player."
            ))
          Grid(alignment: .center, horizontalSpacing: 12, verticalSpacing: 10) {
            GridRow {
              Text(tr("消行", "Lines"))
              ForEach(0...4, id: \.self) { Text("\($0)") }
            }.foregroundStyle(.secondary)
            Divider()
            GridRow {
              Text(tr("得分", "Points"))
              ForEach([10, 100, 300, 500, 800], id: \.self) {
                Text("\($0)").frame(maxWidth: .infinity)
              }
            }
            GridRow {
              Text(tr("干扰行", "Sent"))
              ForEach(0...4, id: \.self) { Text("\([0,0,1,2,4][$0])") }
            }
          }.monospacedDigit().lineLimit(1).minimumScaleFactor(0.75)
            .frame(maxWidth: .infinity).padding(.vertical, 14).arenaSurface()
          Text(
            tr(
              "连续消行从第二次起，每多一连加 50 分，每次多发 1 行。先抵消自己待接收的干扰行，剩余发给对手。",
              "From the second consecutive clear, add 50 points per combo level and send one extra line. Attacks cancel incoming lines first."
            ))
          Text(
            tr(
              "未消行时，底部最多升起 4 行。最后一名存活者获胜。到达回合上限时，存活者先比得分，再比消行数。",
              "Without a clear, up to four incoming lines rise. The last survivor wins. At the round limit, score wins, then lines cleared."
            ))
        }.padding(20).font(.subheadline).lineSpacing(4)
      }
      .background(Color.ink.ignoresSafeArea())
      .arenaSwipeBack { dismiss() }
      .navigationTitle(tr("对战规则", "Rules")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(tr("完成", "Done")) { dismiss() } }
    }
  }
}
