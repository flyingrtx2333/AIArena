import SwiftUI

struct CouncilScene {
  struct Member: Identifiable {
    let id: String
    let model: String
    let actor: String
    let name: String
    let role: String
    let alive: Bool
    let color: Color
    let dot: Color
    let sheriff: Bool
    let cause: String
    let deathDay: Int
    var human = false
    var reserved = false
    var originalName = ""
    var replayArt: String?
    var illustration: String { replayArt ?? actor }

    @MainActor @ViewBuilder func face(size: CGFloat) -> some View {
      if reserved || actor == "unassigned" {
        Image(systemName: "person.badge.plus").foregroundStyle(Color.dim)
          .frame(width: size, height: size).background(Color.ice.opacity(0.15), in: Circle())
      } else {
        PlayerFace(avatar: illustration, size: size, initials: name)
      }
    }
  }
  struct Ballot {
    let from: String
    let to: String
    let weight: Double
  }
  let beat: CouncilBeat
  let waiting: Bool
  let landed: Bool
  let resting: Bool
  let hasPublicSpeech: Bool
  let thinkingSeat: String?
  let people: [Member]
  let positions: [String: CGPoint]

  private static func positions(for seats: [String]) -> [String: CGPoint] {
    var points = [String: CGPoint]()
    for (index, seat) in seats.enumerated() {
      let angle = (Double(index) - 0.5) * 2 * Double.pi / Double(seats.count) - Double.pi / 2
      points[seat] = CGPoint(x: 500 + cos(angle) * 385, y: 510 + sin(angle) * 315)
    }
    return points
  }
  let votes: [Ballot]
  let lines: [Field]
  @MainActor init(_ s: Spectator) {
    waiting = false
    let cue = s.director.beat
    beat = cue
    landed = s.director.landed
    let records = s.lines
    lines = records
    thinkingSeat = nil
    resting = false
    hasPublicSpeech = landed && Self.matchesSpeech(beat, records.last)
    let seats = s.seats
    let actors = seats.map { seat in
      let selected = s.frame["actors"][seat].text
      return selected.isEmpty ? s.model(seat) : selected
    }
    let illustrations = Cast.artwork(for: actors)
    let originalNames = seats.map(s.name)
    let names = CouncilText.distinctNames(originalNames.map(CouncilText.publicName))
    let atEnd = cue.kind == .finish && s.director.landed
    let previousSheriff = s.director.before["sheriff"].text
    let turnRecords = records.filter { $0["turn"].int == s.node.turn }
    let sheriff =
      turnRecords.last { ["sheriff", "badge"].contains($0["type"].text) }?["target"].text
      ?? previousSheriff
    let revealed = turnRecords.first { $0["type"].text == "fool" }?["seat"].text
    let alive = Set(seats.filter(s.councilAlive))
    positions = Self.positions(for: seats)
    people = seats.enumerated().map { i, seat in
      let p = s.councilPlayers[seat]
      let known = s.reveal || atEnd || p["revealed"].flag || seat == revealed
      let name = names[i]
      let color = Color(
        rgb: known
          ? [
            "wolf": 0xff938c, "villager": 0x89e5c6, "witch": 0xd4b4fa, "seer": 0x9adaff,
            "hunter": 0xffd58e,
          ][p["role"].text] ?? 0xa9d9ff : 0xced3df)
      let final = s.state["players"][seat]
      let dead = !alive.contains(seat)
      let cause = dead && (s.reveal || atEnd) ? final["death_cause"].text : ""
      return Member(
        id: seat, model: s.model(seat),
        actor: actors[i],
        name: name, role: known ? p["role_name"].text : "",
        alive: alive.contains(seat), color: color,
        dot: Color(
          rgb: [
            0xa7d7ff, 0xff9284, 0xb9a1ff, 0x83e5c3, 0xffce6f, 0x97adff, 0xffabd6, 0xc4a1fa,
            0x86e3ed, 0xc9f47e, 0xf0ac6f, 0xf2859d,
          ][i % 12]), sheriff: seat == sheriff && !dead,
        cause: dead && cause.isEmpty ? "出局" : cause, deathDay: dead ? final["death_day"].int : 0,
        originalName: originalNames[i], replayArt: illustrations[i])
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
  // Only the server's public daytime speaker can light up a seat. Never infer
  // night roles from the current task, an earlier beat or a private prompt.
  static func publicThinker(in room: Field) -> String? {
    let key = room["thinking"].text
    let state = room["state"]
    let seat = room["seats"][key]
    guard !key.isEmpty, room["phase"].text == "playing", !room["paused"].flag,
      state["phase"].text == "day_speech", state["result"].text.isEmpty,
      state["speaker"].text == key, seat.exists, !seat["human"].flag, !seat["reserved"].flag,
      state["players"][key]["alive"].flag
    else { return nil }
    return key
  }

  // Only the authenticated player's own seat may borrow profile data.
  // Preserve room aliases and never assign the viewer's photo to the host.
  static func roomIdentities(_ room: Field, profile: Field) -> Field {
    let seats = room["seats"]
    let me = room["me"].text
    var updates = [String: Field]()
    for id in seats.keys {
      let info = seats[id]
      guard !info["reserved"].flag else { continue }
      let human = info["human"].flag
      let own = human && !me.isEmpty && me == id
      var fields = [String: Field]()
      if own {
        let avatar = profile["avatar"].text
        if !avatar.isEmpty && (info["avatar"].text.isEmpty || avatar.hasPrefix("custom-")) {
          fields["avatar"] = Field(avatar)
        }
      }
      if info["name"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        let candidates = [room["names"][id].text, room["state"]["names"][id].text,
          own ? profile["name"].text : "", human ? "" : Hub.label(info["model"].text),
          human ? "" : Hub.label(info["avatar"].text), info["position"].text]
        let name = candidates.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        fields["name"] = Field(name ?? id)
      }
      if !fields.isEmpty { updates[id] = info.adding(fields) }
    }
    return updates.isEmpty ? room : room.adding(["seats": seats.adding(updates)])
  }

  @MainActor init(room: Field, director: CouncilDirector, faces: RoomFaces) {
    let state = room["state"]
    let seats = room["seats"]
    let waiting = room["phase"].text == "lobby"
    self.waiting = waiting
    let names = CouncilText.roomNames(seats)
    let keys = seats.keys
    let logRows = state["log"].rows
    beat = waiting ? CouncilBeat(.phase, "选人", day: 0) : director.beat
    landed = director.landed
    thinkingSeat = Self.publicThinker(in: room)
    resting = director.stillFrame || director.complete || thinkingSeat != nil
    // The journal can already contain the next few turns in a single room update.
    // A cutaway only knows the rows reached by its own shot.
    let reached = landed ? director.cutoff : max(0, beat.cutoff - 1)
    lines = resting ? logRows : Array(logRows.prefix(reached))
    hasPublicSpeech = landed && !resting && Self.matchesSpeech(beat, lines.last)
    let sheriff = waiting ? "" : state["sheriff"].text
    let rolePalette: [String: Int] = [
      "wolf": 0xff938c, "villager": 0x89e5c6, "witch": 0xd4b4fa, "seer": 0x9adaff,
      "hunter": 0xffd58e, "fool": 0xffd58e,
    ]
    let dotPalette = [
      0xa7d7ff, 0xff9284, 0xb9a1ff, 0x83e5c3, 0xffce6f, 0x97adff, 0xffabd6, 0xc4a1fa,
      0x86e3ed, 0xc9f47e, 0xf0ac6f, 0xf2859d,
    ]
    positions = Self.positions(for: keys)
    people = keys.enumerated().map { i, key in
      let info = seats[key]
      let p = state["players"][key]
      let roleKey = waiting ? "" : p["role"].text
      let roleName = waiting ? "" : p["role_name"].text
      let alive = waiting || !p.exists || p["alive"].flag
      let displayName = names[key] ?? key
      let portrait = info["human"].flag ? info["avatar"].text : faces.portraits[key] ?? Cast.lineup[i % Cast.lineup.count]
      let cause = alive ? "" : (p["cause"].text.isEmpty ? p["death_cause"].text : p["cause"].text)
      return Member(
        id: key,
        model: portrait, actor: portrait,
        name: displayName,
        role: roleName,
        alive: alive,
        color: Color(rgb: rolePalette[roleKey] ?? 0xced3df),
        dot: Color(rgb: dotPalette[i % dotPalette.count]),
        sheriff: key == sheriff && alive,
        cause: !alive && cause.isEmpty ? "出局" : cause,
        deathDay: alive ? 0 : p["death_day"].int,
        human: info["human"].flag, reserved: info["reserved"].flag, originalName: info["name"].text
      )
    }
    let currentDay = max(1, state["day"].int)
    let latestVoteTurn = logRows.last { ["vote", "election_vote"].contains($0["type"].text) }?["turn"].int
    votes = logRows.compactMap { r in
      guard ["vote", "election_vote"].contains(r["type"].text),
        keys.contains(r["target"].text),
        r["day"].int == currentDay || r["turn"].int == latestVoteTurn
      else { return nil }
      let from = r["seat"].text
      return Ballot(
        from: from, to: r["target"].text,
        weight: r["weight"].exists ? r["weight"].double : from == sheriff ? 1.5 : 1)
    }
  }
  var composition: String {
    let alive = people.filter(\.alive)
    if waiting { return tr("\(people.count) 个席位", "\(people.count) seats") }
    guard !alive.contains(where: { $0.role.isEmpty }) else { return tr("\(alive.count) 人存活", "\(alive.count) alive") }
    let wolves = alive.filter { $0.role == "狼人" }.count
    let villagers = alive.filter { $0.role == "村民" }.count
    let specials = alive.count - wolves - villagers
    return CouncilText.lineup(wolves: wolves, villagers: villagers, specials: specials)
  }
  func person(_ id: String) -> Member? { people.first { $0.id == id } }

  private static func matchesSpeech(_ beat: CouncilBeat, _ row: Field?) -> Bool {
    guard beat.kind == .speech, let row, row["type"].text == "speech", !row["secret"].flag,
      !beat.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { return false }
    return row["seat"].text == beat.source && row["text"].text == beat.text
  }

  // A manual history card, a private whisper and a future journal row have no audience.
  func exchange(for member: Member, closeUp: Bool) -> StageCue.Exchange? {
    guard member.alive, hasPublicSpeech else { return nil }
    let speaker = member.id == beat.source
    let toward = speaker ? beat.target : beat.source
    guard toward != member.id, let from = positions[member.id], let to = positions[toward]
    else { return nil }
    let dx = (to.x - from.x) * (from.x > 500 ? -1 : 1)
    let dy = to.y - from.y
    let distance = max(1, hypot(dx, dy))
    let sight = closeUp ? CGPoint(x: 0.84, y: speaker ? 0.05 : -0.05)
      : CGPoint(x: 0.17 + 0.72 * dx / distance, y: 0.62 * dy / distance)
    return StageCue.Exchange(sight: sight, heard: speaker ? "" : beat.text,
      addressed: !speaker && beat.target == member.id)
  }

  func name(_ id: String) -> String { person(id)?.name ?? id }
  func total(_ id: String) -> Double { votes.filter { $0.to == id }.reduce(0) { $0 + $1.weight } }
  func tally(_ id: String) -> String { CouncilText.votes(total(id)) }
  func entry(_ line: Field, includeNote: Bool = true) -> String {
    CouncilText.log(line, name: { key in
      guard !key.isEmpty else { return "" }
      return person(key)?.name ?? people.first { $0.originalName == key }?.name ?? key
    }, includeNote: includeNote)
  }
  var targetNames: String { beat.targets.map(name).joined(separator: CouncilText.separator) }
  var result: String {
    guard landed else { return "" }
    if beat.kind == .tally && beat.targets.count == 1 && total(beat.target) > 0 {
      return tally(beat.target) + " · " + gameText(beat.outcome)
    }
    return gameText(beat.outcome)
  }
  var isDay: Bool {
    if beat.kind == .dawn { return !beat.transition || landed }
    if beat.kind == .dusk { return !landed }
    return !beat.night
  }
  var heading: String {
    if waiting { return tr("房间准备", "Lobby") }
    if beat.transition && !landed { return gameText(beat.title) }
    let label = beat.kind == .dawn && landed ? beat.outcome : beat.title
    return CouncilText.round(beat.day, night: !isDay) + " · " + gameText(label)
  }
  var path: String {
    if waiting { return composition }
    let source = name(beat.source)
    if beat.transition && (!landed || beat.kind != .dawn) { return gameText(beat.title) }
    if beat.kind == .finish { return landed ? result : gameText("终局") }
    if beat.kind == .dawn || beat.kind == .tally {
      if !landed { return gameText(beat.kind == .dawn ? "天亮了" : "正在计票") }
      return targetNames.isEmpty ? result : targetNames + " · " + result
    }
    if source.isEmpty { return gameText(beat.title) }
    if targetNames.isEmpty || beat.target == beat.source {
      return source + " · " + (result.isEmpty ? gameText(beat.title) : result)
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
    return source + "  " + gameText(verb) + "  →  " + targetNames
  }
  var narration: String {
    if !landed || beat.kind == .dusk || beat.kind == .opening { return "" }
    if beat.kind == .seer && !result.isEmpty {
      return tr("查验结果 · ", "Inspection · ") + result + "   " + reason
    }
    return reason
  }
  private var reason: String {
    let text = beat.text
    if [.speech, .farewell].contains(beat.kind) { return text }
    if let row = lines.last, row["text"].text == text {
      if row["type"].text == "whisper" { return text }
      if [.dawn, .phase, .tally].contains(beat.kind) { return entry(row) }
    }
    return [.phase, .finish, .tally, .dawn].contains(beat.kind) ? gameText(text) : CouncilText.note(text)
  }
}

struct CouncilView: View {
  let s: Spectator
  let automaticCamera: Bool
  let inspect: (String) -> Void
  @State private var tab = 0
  @State private var pinned: String?
  @Environment(\.dismiss) private var dismiss
  @State private var dismissedShot: Int?
  @State private var resume = false
  @State private var report = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private func focus(_ scene: CouncilScene) -> CouncilScene.Member? {
    if let pinned { return scene.person(pinned) }
    let d = s.director
    guard automaticCamera, !reduceMotion, s.speed < 4, scene.landed,
      dismissedShot != d.shotID, d.stillFrame || d.reactionReady,
      ![.phase, .dawn, .dusk, .finish, .opening].contains(scene.beat.kind)
    else { return nil }
    if scene.beat.kind == .tally {
      guard scene.beat.targets.count == 1, scene.total(scene.beat.target) > 0 else { return nil }
      return scene.person(scene.beat.target)
    }
    return scene.person(scene.beat.source)
  }
  private func manual(_ id: String) {
    if pinned == nil { resume = s.playing }
    s.playing = false
    pinned = id
  }
  private func back() {
    dismissedShot = s.director.shotID
    pinned = nil
    if resume { s.playing = true }
    resume = false
  }

  var body: some View {
    let scene = CouncilScene(s)
    let end = scene.beat.kind == .finish && scene.landed
    let actor = focus(scene)
    GeometryReader { g in
      let wide = g.size.width > g.size.height * 1.3
      let height = wide ? g.size.height : min(g.size.width * 1.05, g.size.height * 0.665)
      let layout = wide ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
      layout {
        ZStack {
          if actor == nil {
            CouncilStage(
              scene: scene, director: s.director,
              auto: automaticCamera && s.speed < 4 && !reduceMotion
                && dismissedShot != s.director.shotID,
              reduce: reduceMotion, playing: s.playing, speed: s.speed, inspect: manual
            )
            .overlay(alignment: .topTrailing) {
              if s.reveal && !end && (!scene.beat.transition || s.director.stillFrame) {
                CouncilOddsBar(s: s)
              }
            }
            .transition(.asymmetric(insertion: .identity, removal: .opacity))
          }
          if let actor {
            CouncilFocus(
              scene: scene, member: actor, manual: pinned != nil, playing: s.playing, speed: s.speed, close: back,
              switchSeat: { delta in
                guard let i = scene.people.firstIndex(where: { $0.id == actor.id }) else { return }
                let n = scene.people.count
                manual(scene.people[(i + n + delta) % n].id)
              }, details: { inspect(actor.id) }
            )
            .id(actor.id).transition(CouncilFocusTransition())
          }
        }.animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: actor?.id)
          .frame(
            width: wide ? min(g.size.width * 0.56, height * 1.4) : g.size.width, height: height
          ).clipped()
        VStack(spacing: 0) {
          tabs
          Divider()
          history(scene)
        }
      }
      if end && report {
        CouncilReport(s: s, scene: scene, close: { report = false }).transition(.opacity)
      }
    }
    .arenaSwipeBack {
      if report { report = false }
      else if actor != nil { back() }
      else { dismiss() }
    }
    .onChange(of: end, initial: true) { _, value in report = value }
    .onChange(of: s.director.shotID) { _, _ in
      pinned = nil
      resume = false
    }
    .onChange(of: s.reveal) { _, _ in
      pinned = nil
      resume = false
    }
    .onChange(of: s.playing) { _, value in
      if value {
        pinned = nil
        resume = false
      }
    }
    .onChange(of: automaticCamera) { _, _ in
      dismissedShot = nil
      pinned = nil
      resume = false
    }
  }
  private var tabs: some View {
    HStack(spacing: 12) {
      ForEach(0..<3, id: \.self) { i in
        Button {
          tab = i
        } label: {
          Label(
            [tr("实录", "Log"), gameText("席位"), gameText("票型")][i], systemImage: ["text.bubble", "person.2", "chart.bar.xaxis"][i]
          )
          .frame(height: 39).overlay(alignment: .bottom) {
            if tab == i { Rectangle().fill(Color.sand).frame(height: 2) }
          }
        }.foregroundStyle(tab == i ? Color.sand : .dim).accessibilityIdentifier("council-tab-\(i)")
      }
      Spacer(minLength: 0)
      if s.director.beat.kind == .finish && s.director.landed {
        Button(tr("终局复盘", "Recap")) { report = true }.foregroundStyle(Color.sand)
      } else {
        Text(s.reveal ? gameText("含密语") : gameText("公开视角")).foregroundStyle(Color.dim)
      }
      if s.position > 0 {
        StageButton("arrow.counterclockwise", gameText("重播本段")) { s.replayAction() }
          .foregroundStyle(Color.sand).accessibilityIdentifier("council-replay")
      }
    }.font(.system(size: 13)).lineLimit(1).minimumScaleFactor(0.76).padding(.horizontal, 12)
  }
  func history(_ scene: CouncilScene) -> some View {
    let roster = tab == 1 || s.position == 0 && tab == 0
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 9) {
        if roster {
          Text(gameText("本局阵容")).font(.system(size: 17, weight: .semibold, design: .serif))
            .foregroundStyle(Color.sand)
          if s.reveal {
            let counts = Dictionary(grouping: scene.people, by: \.role)
            let roles = ["狼人", "村民", "预言家", "女巫", "猎人", "愚者"]
            Text(
              roles.compactMap { r in counts[r].map { group in
                if group.count == 1 { return gameText(r) }
                return tr("\(group.count) \(r)", "\(group.count) " + (r == "狼人" ? "Wolves" : gameText(r) + "s"))
              } }
                .joined(separator: " · ")
            )
            .font(.subheadline).foregroundStyle(Color.dim)
          }
          ForEach(scene.people) { p in
            Divider()
            Button {
              inspect(p.id)
            } label: {
              HStack {
                Circle().fill(p.dot).frame(width: 6, height: 6)
                p.face(size: 24)
                Text(p.name).bold().lineLimit(1).minimumScaleFactor(0.72)
                if !p.alive { Text(gameText(p.cause)).foregroundStyle(Color.dim) }
                Spacer()
                Text(p.role.isEmpty ? gameText("身份未知") : gameText(p.role)).foregroundStyle(p.color)
                Image(systemName: "chevron.right").foregroundStyle(Color.dim)
              }.font(.subheadline).frame(minHeight: 26).contentShape(Rectangle())
            }
          }
        } else if tab == 2 {
          CouncilVotes(scene: scene)
        } else {
          let entries = scene.lines
          ForEach(Array(entries.enumerated()), id: \.offset) { i, line in
            if i == 0 || line["day"].int != entries[i - 1]["day"].int {
              HStack {
                Divider().frame(height: 1)
                Text(CouncilText.round(max(1, line["day"].int), night: false)).fixedSize()
                Divider().frame(height: 1)
              }
              .font(.caption.bold()).foregroundStyle(Color.sand).frame(maxWidth: .infinity)
            }
            Self.entry(line, scene)
          }
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
    }.defaultScrollAnchor(roster ? .top : .bottom).id("\(roster ? 0:scene.lines.count)-\(tab)")
      .scrollIndicators(.hidden)
  }
  @ViewBuilder static func entry(_ line: Field, _ scene: CouncilScene) -> some View {
    let type = line["type"].text
    if let p = scene.person(line["seat"].text), type != "death" {
      VStack(alignment: .leading, spacing: 7) {
        HStack(spacing: 6) {
          Circle().fill(p.dot).frame(width: 6, height: 6)
          if p.human {
            p.face(size: 18)
          } else {
            DuelLogo(model: p.actor).frame(width: 16, height: 16)
          }
          Text(p.name).font(.subheadline.bold())
          Spacer()
          if line["secret"].flag {
            Text(gameText("密语")).foregroundStyle(Color(rgb: 0xd4b4fa))
          } else {
            let activity =
              type == "speech" && !line["target"].text.isEmpty
              ? gameText("怀疑") + " " + scene.name(line["target"].text)
              : gameText(type == "vote" ? "投票" : CouncilNode.names[type] ?? "")
            Text(activity).foregroundStyle(Color.dim)
          }
        }.font(.caption)
        ArenaOriginalText(scene.entry(line)).font(.system(size: 14)).foregroundStyle(Color(rgb: 0xc4c8d9))
          .lineSpacing(4).padding(.leading, 15)
        Divider()
      }
    } else {
      Text(scene.entry(line)).font(.subheadline).multilineTextAlignment(.center)
        .foregroundStyle(type == "death" ? Color(rgb: 0xff9988) : .dim)
        .frame(maxWidth: .infinity).padding(.vertical, 6)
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
              if member.human || member.reserved {
                member.face(size: 76)
              } else {
                Portrait(model: member.illustration).frame(width: 82, height: 102)
              }
              VStack(alignment: .leading, spacing: 7) {
                Text(member.name).font(.title3.bold())
                if !member.human && !member.reserved {
                  HStack(spacing: 5) {
                    ModelMark(model: member.model)
                    Text(Hub.label(member.model)).font(.subheadline).foregroundStyle(Color.slate)
                  }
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

// Group only votes already shown by the director, including abstentions.
// A runoff and a sheriff election each have their own turn.
struct CouncilVotes: View {
  let scene: CouncilScene
  var body: some View {
    let rows = scene.lines.filter { ["vote", "election_vote"].contains($0["type"].text) }
    let rounds = Dictionary(grouping: rows, by: { $0["turn"].int })
    if rows.isEmpty { Text(gameText("尚未投票")).foregroundStyle(Color.dim) }
    ForEach(rounds.keys.sorted(), id: \.self) { turn in
      if let ballots = rounds[turn], let first = ballots.first {
        let groups = Dictionary(grouping: ballots, by: { $0["target"].text })
        let again = rows.contains {
          $0["turn"].int < turn && $0["day"].int == first["day"].int
            && $0["type"].text == first["type"].text
        }
        VStack(alignment: .leading, spacing: 10) {
          Text(
            CouncilText.round(first["day"].int, night: false) + " · "
              + gameText(first["type"].text == "vote" ? "放逐投票" : "警长竞选")
              + (again ? tr(" · 复投", " · Runoff") : "")
          )
          .font(.subheadline.bold()).foregroundStyle(Color.sand)
          ForEach(
            groups.keys.sorted { a, b in
              let x = total(groups[a] ?? [])
              let y = total(groups[b] ?? [])
              return x == y ? a < b : x > y
            }, id: \.self
          ) { target in
            let ballots = groups[target] ?? []
            HStack(spacing: 7) {
              Text(target.isEmpty ? gameText("弃票") : scene.name(target)).font(.footnote.bold())
                .frame(width: 60, alignment: .leading).lineLimit(1).minimumScaleFactor(0.72)
              LazyVGrid(
                columns: [GridItem(.adaptive(minimum: 56), spacing: 4)], alignment: .leading,
                spacing: 4
              ) {
                ForEach(Array(ballots.enumerated()), id: \.offset) { _, vote in
                  if let p = scene.person(vote["seat"].text) {
                    Text(p.name + (weight(vote) > 1 ? " ×1.5" : "")).font(.caption.bold())
                      .foregroundStyle(p.dot)
                      .lineLimit(1).minimumScaleFactor(0.67).padding(4).background(
                        .white.opacity(0.07), in: RoundedRectangle(cornerRadius: 4))
                  }
                }
              }
              Text(CouncilText.votes(total(ballots))).font(.footnote.monospacedDigit())
                .fixedSize()
            }
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12).background(
          .white.opacity(0.025), in: RoundedRectangle(cornerRadius: 12)
        )
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.sand.opacity(0.2)))
      }
    }
  }
  private func weight(_ row: Field) -> Double {
    if row["weight"].exists { return row["weight"].double }
    if row["turn"].int == scene.lines.last?["turn"].int,
      let vote = scene.votes.first(where: { $0.from == row["seat"].text })
    {
      return vote.weight
    }
    return 1
  }
  private func total(_ rows: [Field]) -> Double { rows.reduce(0) { $0 + weight($1) } }
}
