import SwiftUI

struct CouncilScene {
  struct Member: Identifiable {
    let id: String
    let model: String
    let name: String
    let role: String
    let alive: Bool
    let color: Color
    let sheriff: Bool
  }
  struct Ballot {
    let from: String
    let to: String
    let weight: Double
  }
  let beat: CouncilBeat
  let landed: Bool
  let people: [Member]
  let votes: [Ballot]
  let lines: [Field]
  @MainActor init(_ s: Spectator) {
    let cue = s.director.beat
    beat = cue
    landed = s.director.landed
    let records = s.lines
    lines = records
    let seats = s.seats
    let names = seats.map(s.name)
    let atEnd = cue.kind == .finish && s.director.landed
    let previousSheriff = s.director.before["sheriff"].text
    let turnRecords = records.filter { $0["turn"].int == s.node.turn }
    let sheriff =
      turnRecords.last { ["sheriff", "badge"].contains($0["type"].text) }?["target"].text
      ?? previousSheriff
    let revealed = turnRecords.first { $0["type"].text == "fool" }?["seat"].text
    let alive = Set(seats.filter(s.councilAlive))
    people = seats.enumerated().map { i, seat in
      let p = s.councilPlayers[seat]
      let known = s.reveal || atEnd || p["revealed"].flag || seat == revealed
      let name = names.filter { $0 == names[i] }.count > 1 ? "\(i+1)号 " + names[i] : names[i]
      let color: Color =
        known && p["team"].text == "wolf" ? Color(rgb: 0xff938c) : Color(rgb: 0xa9d9ff)
      return Member(
        id: seat, model: s.model(seat), name: name, role: known ? p["role_name"].text : "",
        alive: alive.contains(seat), color: color, sheriff: seat == sheriff && alive.contains(seat))
    }
    votes = records.compactMap { r in
      guard r["turn"].int == s.node.turn, ["vote", "election_vote"].contains(r["type"].text),
        seats.contains(r["target"].text)
      else { return nil }
      let from = r["seat"].text
      return Ballot(
        from: from, to: r["target"].text,
        weight: r["weight"].exists ? r["weight"].double : from == previousSheriff ? 1.5 : 1)
    }
  }
  func person(_ id: String) -> Member? { people.first { $0.id == id } }
  func name(_ id: String) -> String { person(id)?.name ?? id }
  func total(_ id: String) -> Double { votes.filter { $0.to == id }.reduce(0) { $0 + $1.weight } }
  func tally(_ id: String) -> String { String(format: "%g 票", total(id)) }
  var targetNames: String { beat.targets.map(name).joined(separator: "、") }
  var result: String {
    guard landed else { return "" }
    if beat.kind == .tally && beat.targets.count == 1 && total(beat.target) > 0 {
      return tally(beat.target) + " · " + beat.outcome
    }
    return beat.outcome
  }
  var isDay: Bool {
    if beat.kind == .dawn { return !beat.transition || landed }
    if beat.kind == .dusk { return !landed }
    return !beat.night
  }
  var heading: String {
    if beat.transition && !landed { return gameText(beat.title) }
    let label = beat.kind == .dawn && landed ? beat.outcome : beat.title
    return tr("第 \(beat.day) \(isDay ? "天":"夜") · ", "Round \(beat.day) \(isDay ? "天":"夜") · ")
      + label
  }
  var path: String {
    let source = name(beat.source)
    if beat.transition && (!landed || beat.kind != .dawn) { return gameText(beat.title) }
    if beat.kind == .finish { return landed ? result : "终局" }
    if beat.kind == .dawn || beat.kind == .tally {
      if !landed { return beat.kind == .dawn ? "天亮了" : "正在计票" }
      return targetNames.isEmpty ? result : targetNames + " · " + result
    }
    if source.isEmpty { return beat.title }
    if targetNames.isEmpty || beat.target == beat.source {
      return source + " · " + (result.isEmpty ? beat.title : result)
    }
    let verb: String
    switch beat.kind {
    case .speech: verb = beat.outcome
    case .proposal: verb = "提议"
    case .wolf: verb = "袭击"
    case .heal: verb = "救助"
    case .poison: verb = "下毒"
    case .seer: verb = "查验"
    case .hunter: verb = "开枪"
    case .badge: verb = "传徽"
    default: verb = "投给"
    }
    return source + "  " + verb + "  →  " + targetNames
  }
  var narration: String {
    if !landed || beat.kind == .dusk || beat.kind == .opening { return "" }
    if beat.kind == .seer && !result.isEmpty {
      return "查验结果 · " + result + "   " + reason
    }
    return reason
  }
  private var reason: String {
    let text = beat.text
    if [.speech, .farewell, .dawn, .phase, .finish, .tally, .dusk, .opening].contains(beat.kind) {
      return text
    }
    if let i = text.firstIndex(of: "（"), let j = text.lastIndex(of: "）"), i < j {
      return String(text[text.index(after: i)..<j])
    }
    if let i = text.firstIndex(of: "：") { return String(text[text.index(after: i)...]) }
    return ""
  }
}

struct CouncilView: View {
  let s: Spectator
  let automaticCamera: Bool
  @State private var tab = 0
  let inspect: (String) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    let scene = CouncilScene(s)
    GeometryReader { g in
      let wide = g.size.width > g.size.height * 1.3
      let height = wide ? g.size.height : min(g.size.width * 1.06, g.size.height * 0.675)
      let layout = wide ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
      layout {
        CouncilStage(
          scene: scene, director: s.director, auto: automaticCamera && !reduceMotion,
          reduce: reduceMotion, inspect: inspect
        )
        .frame(width: wide ? min(g.size.width * 0.56, height * 1.4) : g.size.width, height: height)
        VStack(spacing: 0) {
          if scene.beat.kind != .opening { caption(scene, compact: g.size.height < 525) }
          tabs
          Divider()
          history(scene)
        }
      }
    }
  }
  func caption(_ scene: CouncilScene, compact: Bool) -> some View {
    let tint = scene.beat.kind.light
    return HStack(spacing: 6) {
      VStack(alignment: .leading, spacing: 5) {
        Text(scene.path).font(.system(size: compact ? 15 : 17, weight: .bold)).foregroundStyle(tint)
          .lineLimit(1).minimumScaleFactor(0.62).accessibilityIdentifier("council-action")
        if !scene.narration.isEmpty {
          Text(scene.narration).font(.system(size: compact ? 12 : 14)).foregroundStyle(
            Color(rgb: 0xe7e5ef)
          ).lineSpacing(2)
            .lineLimit(compact ? 2 : 3).minimumScaleFactor(0.86).accessibilityIdentifier(
              "council-narration")
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
      StageButton("arrow.counterclockwise", gameText("重播本段")) { s.replayAction() }
        .foregroundStyle(tint).accessibilityIdentifier("council-replay")
    }.padding(.leading, 15).padding(.trailing, 8).frame(height: compact ? 65 : 88)
      .background(
        LinearGradient(
          colors: [scene.beat.kind.ink.opacity(0.14), .clear], startPoint: .leading,
          endPoint: .trailing)
      )
      .overlay(alignment: .leading) {
        Rectangle().fill(tint).frame(width: 2).padding(.vertical, 12)
      }
  }
  private var tabs: some View {
    HStack(spacing: 16) {
      ForEach(0..<3, id: \.self) { i in
        Button {
          tab = i
        } label: {
          Label(
            ["实录", "席位", "票型"][i], systemImage: ["text.bubble", "person.2", "chart.bar.xaxis"][i]
          )
          .frame(height: 37).overlay(alignment: .bottom) {
            if tab == i { Rectangle().fill(Color.sand).frame(height: 2) }
          }
        }.foregroundStyle(tab == i ? Color.sand : .dim).accessibilityIdentifier("council-tab-\(i)")
      }
      Spacer(minLength: 4)
      Text(s.reveal ? gameText("含密语") : gameText("公开视角")).foregroundStyle(Color.dim)
    }.font(.system(size: 13)).lineLimit(1).minimumScaleFactor(0.77).padding(.horizontal, 13)
  }
  func history(_ scene: CouncilScene) -> some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 10) {
        if tab == 1 || s.position == 0 && tab == 0 {
          Text(gameText("本局阵容")).font(.headline).foregroundStyle(Color.sand)
          if s.reveal {
            let counts = Dictionary(grouping: scene.people, by: \.role)
            Text(
              counts.keys.sorted().map { "\(counts[$0]?.count ?? 0) \($0)" }.joined(
                separator: " · ")
            ).font(.caption).foregroundStyle(Color.dim)
          }
          ForEach(scene.people) { p in
            Button {
              inspect(p.id)
            } label: {
              HStack {
                ParticipantFace(model: p.model)
                Text(Hub.label(p.model)).bold().lineLimit(1).minimumScaleFactor(0.72)
                if !p.alive { Text(gameText("出局")).foregroundStyle(Color.dim) }
                Spacer()
                Text(p.role.isEmpty ? gameText("身份未知") : gameText(p.role)).foregroundStyle(p.color)
                Image(systemName: "chevron.right").foregroundStyle(Color.dim)
              }.font(.subheadline).frame(minHeight: 40)
            }
          }
        } else {
          let entries = scene.lines.reversed().filter {
            tab == 0 || ["vote", "election_vote"].contains($0["type"].text)
          }
          if tab == 2 && !scene.votes.isEmpty {
            Text(
              scene.people.filter { scene.total($0.id) > 0 }.map {
                $0.name + " " + scene.tally($0.id)
              }.joined(separator: "   ")
            ).font(.caption.bold()).foregroundStyle(Color.sand)
          }
          if entries.isEmpty { Text(gameText("尚未投票")).foregroundStyle(Color.dim) }
          ForEach(Array(entries.enumerated()), id: \.offset) { _, line in Self.entry(line, scene) }
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(13)
    }.id("\(scene.lines.count)-\(tab)").scrollIndicators(.hidden)
  }
  static func entry(_ line: Field, _ scene: CouncilScene) -> some View {
    let seat = line["seat"].text
    return VStack(alignment: .leading, spacing: 7) {
      HStack {
        if let member = scene.person(seat) {
          ParticipantFace(model: member.model, size: 24)
        }
        Text(
          seat.isEmpty ? tr("第 \(line["day"].int) 天", "Day \(line["day"].int)") : scene.name(seat)
        ).font(.subheadline.bold())
        Spacer()
        if line["secret"].flag { Text(gameText("密语")).foregroundStyle(Color(rgb: 0xc895f5)) }
        Text(gameText(CouncilNode.names[line["type"].text] ?? "")).foregroundStyle(Color.dim)
      }.font(.caption)
      Text(line["text"].text).font(.subheadline).foregroundStyle(Color.dim).lineSpacing(3).padding(
        .leading, 14)
      Divider()
    }
  }
}

struct CouncilDetail: View {
  let scene: CouncilScene
  let seat: String
  let close: () -> Void

  var body: some View {
    let lines = scene.lines.filter { $0["seat"].text == seat }
    ArenaDialog(
      title: tr("席位详情", "Seat details"), game: .mafia,
      height: min(540, 230 + CGFloat(lines.count) * 110), close: close
    ) {
      ScrollView {
        if let member = scene.person(seat) {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
              Portrait(model: member.model).frame(width: 82, height: 102)
              VStack(alignment: .leading, spacing: 7) {
                Text(member.name).font(.title3.bold())
                HStack(spacing: 5) {
                  ModelMark(model: member.model)
                  Text(Hub.label(member.model)).font(.subheadline).foregroundStyle(Color.slate)
                }
                HStack {
                  Text(member.role.isEmpty ? gameText("身份未知") : gameText(member.role))
                    .foregroundStyle(member.color)
                  if !member.alive { Text(gameText("已出局")).foregroundStyle(Color.sand) }
                }.font(.caption.bold())
              }
            }
            Divider()
            if lines.isEmpty {
              Text(gameText("暂无记录")).font(.subheadline).foregroundStyle(Color.slate)
            }
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
              CouncilView.entry(line, scene)
            }
          }.padding(.horizontal, 16).padding(.bottom, 16)
        }
      }
    }
  }
}
