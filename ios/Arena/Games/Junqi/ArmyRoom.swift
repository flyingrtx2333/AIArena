import SwiftUI

// Boards always consume the server's seat projection. Never fetch a spectator
// frame to populate a player table.
struct ArmyLayout {
  let offset: Int
  var ranks: [String]
  init?(board: [String], seat: String) {
    guard let side = ["A", "B", "C", "D"].firstIndex(of: seat), board.count == 129 else {
      return nil
    }
    let base = side * 30
    let pieces = FlagMap.slots.map { board[base + $0] }
    guard pieces.count == 25,
      pieces.allSatisfy({ $0.hasPrefix(seat) && !$0.hasSuffix("?") && $0.count > 1 })
    else { return nil }
    offset = base
    ranks = pieces.map { String($0.dropFirst()) }
  }
  var command: String { ranks.map { $0 == "地雷" ? "雷" : String($0.prefix(1)) }.joined() }
  func owns(_ cell: Int) -> Bool { FlagMap.slots.contains(cell - offset) }
  mutating func swap(_ a: Int, _ b: Int) -> Bool {
    guard let i = FlagMap.slots.firstIndex(of: a - offset),
      let j = FlagMap.slots.firstIndex(of: b - offset),
      FlagMap.valid(ranks[i], b - offset), FlagMap.valid(ranks[j], a - offset)
    else { return false }
    ranks.swapAt(i, j)
    return true
  }
}

struct ArmyRoom: View {
  let room: Field
  let submit: (String, String) -> Void
  @State private var draft: ArmyLayout?
  @State private var selected: Int?
  @State private var warning = ""
  @State private var zoom = false
  @State private var stage = FlagDirector()
  private var seat: String { room["me"].text }
  private var state: Field { room["state"] }
  private var prompt: Field { room["prompt"] }
  private var deploying: Bool { prompt["choices"]["deploy"].exists }
  private var board: [String] {
    var result = state["board"].strings.map { FlagVision.piece($0, state["players"], seat) }
    if let draft, deploying, result.count == 129 {
      for (cell, rank) in zip(FlagMap.slots, draft.ranks) {
        result[draft.offset + cell] = seat + rank
      }
    }
    return result
  }
  private func select(_ cell: Int) {
    warning = ""
    if var layout = draft, deploying {
      guard layout.owns(cell) else { return }
      if let first = selected {
        if layout.swap(first, cell) {
          draft = layout
        } else {
          warning = tr("该棋子不能放在这里", "Invalid placement")
        }
        selected = nil
      } else {
        selected = cell
      }
    } else if let first = selected, prompt["legal"][String(first)][String(cell)].exists,
      prompt["choices"]["\(first)-\(cell)"].exists
    {
      selected = nil
      submit("\(first)-\(cell)", "")
    } else {
      selected = selected != cell && prompt["legal"][String(cell)].exists ? cell : nil
    }
  }

  var body: some View {
    let current = board
    let legal = prompt["legal"]
    let targets = selected.map { legal[String($0)].keys.compactMap(Int.init) } ?? []
    let active = state["active"].text
    VStack(spacing: 8) {
      HStack {
        Text(gameText(FlagMap.names[seat] ?? seat)).foregroundStyle(Color.ice)
        Text(
          deploying
            ? tr("秘密布阵", "Deployment")
            : prompt.exists
              ? tr("轮到你行军", "Your move")
              : state["phase"].text == "deploy"
                ? tr("等待布阵", "Waiting for deployment")
                : gameText(FlagMap.names[active] ?? "")
                  + (active.isEmpty ? "" : tr("行军", " to move")))
        Spacer()
        Button {
          zoom.toggle()
        } label: {
          Image(systemName: zoom ? "minus.magnifyingglass" : "plus.magnifyingglass").frame(
            width: 44, height: 44)
        }.accessibilityLabel(tr("缩放棋盘", "Zoom board"))
      }.font(.subheadline.bold())
      if current.count == 129 {
        GeometryReader { geo in
          let d = geo.size.width * (zoom ? 1.85 : 1)
          let k = FlagArt.scale(d) * 100
          ScrollView([.horizontal, .vertical], showsIndicators: false) {
            ZStack {
              FlagSurface().allowsHitTesting(false)
              FlagPieces(
                stage: stage, board: current, selection: selected, targets: targets, marks: [],
                isPlan: false, force: false,
                traced: FlagRoute(state["log"][0]["path"].numbers),
                traceSeat: state["log"][0]["seat"].text
              )
              .allowsHitTesting(false)
              ForEach(current.indices, id: \.self) { i in
                let point = FlagMap.points[i]
                let target = targets.contains(i)
                let source = legal[String(i)].exists
                Button {
                  select(i)
                } label: {
                  Color.clear.frame(width: k, height: k).contentShape(Rectangle())
                }
                .position(x: d / 2 + point.x * k, y: d * 0.493 + point.y * k)
                .accessibilityLabel(
                  "\(i+1) " + gameText(FlagVision.name(current[i]))
                    + (target ? tr(" 可行军", " Destination") : "")
                )
                .accessibilityIdentifier(
                  target ? "room-destination-\(i)" : source ? "room-source-\(i)" : "room-cell-\(i)"
                )
                .disabled(!target && !source && !(deploying && draft?.owns(i) == true))
              }
            }.frame(width: d, height: d)
          }.scrollDisabled(!zoom).defaultScrollAnchor(.center)
        }.aspectRatio(1, contentMode: .fit).background(
          Color(rgb: 0x1a367a), in: RoundedRectangle(cornerRadius: 14))
        if !warning.isEmpty { Text(warning).foregroundStyle(.orange) }
        if let i = selected, current.indices.contains(i) {
          Text(
            gameText(FlagVision.name(current[i]))
              + (deploying
                ? tr(" · 选择交换位置", " · Choose a piece to swap")
                : tr(" · 选择落点", " · Choose destination"))
          )
          .font(.caption)
        }
        if deploying, let draft {
          HStack {
            Menu(tr("换阵", "Formation")) {
              ForEach(prompt["formations"].keys, id: \.self) { name in
                Button(gameText(name)) {
                  let set = prompt["formations"][name].strings
                  if set.count == 25 {
                    self.draft?.ranks = set
                    selected = nil
                    warning = ""
                  }
                }
              }
              Button(tr("随机换阵", "Shuffle")) {
                self.draft?.ranks = FlagMap.layout(draft.ranks)
                selected = nil
                warning = ""
              }
            }
            Spacer()
            Button(tr("确认布阵", "Deploy")) { submit("deploy", draft.command) }
              .buttonStyle(.borderedProminent).foregroundStyle(.black).accessibilityIdentifier(
                "room-deploy")
          }
        }
      }
    }.onChange(of: prompt["ticket"].text, initial: true) { _, _ in
      selected = nil
      warning = ""
      draft = deploying ? ArmyLayout(board: state["board"].strings, seat: seat) : nil
    }
  }
}
