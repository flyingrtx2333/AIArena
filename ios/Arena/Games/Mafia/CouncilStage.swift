import SwiftUI

extension CouncilBeat.Kind {
  var ink: Color {
    switch self {
    case .wolf, .proposal: Color(rgb: 0xff304e)
    case .seer: Color(rgb: 0x369aff)
    case .heal: Color(rgb: 0x21dba2)
    case .poison, .hold: Color(rgb: 0xac4aff)
    case .hunter: Color(rgb: 0xff752e)
    case .dusk, .opening: Color(rgb: 0x5d7ddb)
    default: Color(rgb: 0xf5ab4e)
    }
  }
  var light: Color {
    switch self {
    case .wolf, .proposal: Color(rgb: 0xffa19a)
    case .seer: Color(rgb: 0x91e5ff)
    case .heal: Color(rgb: 0x96ffd4)
    case .poison, .hold: Color(rgb: 0xe4bdff)
    case .hunter: Color(rgb: 0xffc586)
    case .dusk, .opening: Color(rgb: 0xbcd8ff)
    default: .sand
    }
  }
}

extension CGPoint {
  func moved(_ x: CGFloat, _ y: CGFloat) -> Self { CGPoint(x: self.x + x, y: self.y + y) }
  func towards(_ b: Self, _ t: Double) -> Self { moved((b.x - x) * t, (b.y - y) * t) }
}

/// All paths, impact sprites and touch targets use the same world coordinates.
struct CouncilShot {
  static let center = CGPoint(x: 500, y: 576)
  let scene: CouncilScene
  let p: Double
  let reduced: Bool
  let focus: Double
  let positions: [String: CGPoint]
  let scale: Double
  let offset: CGPoint
  let size: CGFloat
  var beat: CouncilBeat { scene.beat }
  var center: CGPoint { Self.center }
  var tint: Color { beat.kind.light }
  var ink: Color { beat.kind.ink }
  var hitTime: Double { (p - beat.hit) * beat.duration }
  var origin: CGPoint? { positions[beat.source] }
  var target: CGPoint? { positions[beat.target] }
  static func smooth(_ a: Double, _ b: Double, _ p: Double) -> Double {
    let t = min(1, max(0, (p - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  init(scene: CouncilScene, progress: Double, auto: Bool, reduce: Bool) {
    self.scene = scene
    reduced = reduce
    let count = scene.people.count
    let b = scene.beat
    let p = reduce ? (scene.landed ? b.hit + 0.08 : 0) : progress
    self.p = p
    let side: Double = count > 8 ? 119 : 158
    size = side
    let points = scene.positions
    positions = points
    let source = points[b.source] ?? Self.center
    let dest = points[b.target] ?? source
    let moment = (p - b.hit) * b.duration
    let remaining = (1 - p) * b.duration
    // Establish the whole table and let the skill land before pushing in.
    let shot = auto && !reduce && b.focus && points[b.source] != nil
    let returnIn = min(remaining, 3.2 - moment)
    let close = shot ? Self.smooth(0.46, 1.22, moment) * Self.smooth(0, 0.72, returnIn) : 0
    focus = close
    let glide =
      auto && !reduce && !b.kind.ballot && !b.source.isEmpty
      ? Self.smooth(0, 0.18, p) * (1 - Self.smooth(0.79, 1, p)) : 0
    let follow = source.towards(dest, Self.smooth(0.1, b.hit, p))
    // Leave room for the outer seats and their nameplates until the cut-in.
    let zoom = 1 + (count > 8 ? 0.035 : 0.045) * glide
    let anchor = Self.center.towards(follow, 0.035 * glide)
    let zoomed = zoom + (650 / side - zoom) * close
    let projected = Self.center.moved((source.x - anchor.x) * zoom, (source.y - anchor.y) * zoom)
    let landing = projected.towards(CGPoint(x: 236, y: 480), close)
    self.scale = zoomed
    offset = CGPoint(x: landing.x - source.x * zoomed, y: landing.y - source.y * zoomed)
  }
  func screen(_ point: CGPoint) -> CGPoint { offset.moved(point.x * scale, point.y * scale) }
}

// A room avatar can be a player's uploaded photo. Only model seats own a rig.
extension CouncilScene.Member {
  @MainActor @ViewBuilder func portrait(
    index: Int, cue: StageCue, playing: Bool, speed: Double
  ) -> some View {
    if human || reserved || actor == "unassigned" {
      GeometryReader { geo in
        face(size: min(geo.size.width, geo.size.height) * 0.94)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    } else {
      StagePortrait(model: illustration, index: index, cue: cue, playing: playing, speed: speed)
    }
  }
}

struct CouncilStage: View {
  let scene: CouncilScene
  let director: CouncilDirector
  let auto: Bool
  let reduce: Bool
  let playing: Bool
  var speed = 1.0
  var thinkingSince: Date?
  var roomSeat: String?
  let inspect: (String) -> Void
  var body: some View {
    let hall = Image(uiImage: UIImage(named: "hall.webp") ?? UIImage())
    GeometryReader { geo in
      let w = geo.size.width
      let h = geo.size.height
      let d = min(w, h)
      let progress = reduce && !scene.beat.transition ? 0 : director.progress
      let shot = CouncilShot(scene: scene, progress: progress, auto: auto, reduce: reduce)
      let voting = scene.beat.kind.ballot || scene.beat.kind == .tally
      let day = scene.isDay && !voting
      ZStack {
        hall.resizable().scaledToFill()
          .saturation(day ? 0.22 : 1)
          .hueRotation(.degrees(voting ? 102 : 0))
          .brightness(day ? 0.12 : 0)
          .colorMultiply(day ? Color(rgb: 0xffe8c5) : .white)
          .frame(width: w, height: h).scaleEffect(1.04 + shot.focus * 0.21)
          .offset(x: shot.offset.x * 0.013, y: shot.offset.y * 0.008)
        LinearGradient(
          colors: [.black.opacity(0.49), .clear, Color(rgb: 0x0e101a).opacity(0.72)],
          startPoint: .top, endPoint: .bottom)
        Canvas(opaque: false, colorMode: .nonLinear, rendersAsynchronously: true) { ctx, size in
          ctx.translateBy(x: (size.width - d) / 2, y: (size.height - d) / 2)
          ctx.scaleBy(x: d / 1000, y: d / 1000)
          shot.draw(&ctx)
        }
        .allowsHitTesting(false)
        // Keep the actors between the table and the labels/projectiles.
        // Use the same projection as the hit targets, including the speaker lift.
        ForEach(scene.people) { member in
          if let point = shot.positions[member.id] {
            let seat = shot.appearance(member)
            let pos = shot.screen(point.moved(0, seat.lift))
            let height = 1.12 * shot.size * (1 + 0.09 * shot.focus) * shot.scale * d / 1000
            if seat.opacity > 0 {
              member.portrait(
                index: scene.people.firstIndex { $0.id == member.id } ?? 0, cue: seat.cue,
                playing: playing && seat.alive, speed: speed)
                .frame(width: height * 540 / 732, height: height)
                .saturation(seat.alive ? 1 : 0)
                .opacity(seat.opacity)
                .position(x: w / 2 + (pos.x - 500) * d / 1000, y: h / 2 + (pos.y - 500) * d / 1000)
            }
          }
        }
        Canvas(opaque: false, colorMode: .nonLinear, rendersAsynchronously: true) { ctx, size in
          ctx.translateBy(x: (size.width - d) / 2, y: (size.height - d) / 2)
          ctx.scaleBy(x: d / 1000, y: d / 1000)
          shot.foreground(&ctx, drawNames: roomSeat == nil)
        }
        .allowsHitTesting(false)
        ForEach(scene.people) { member in
          if let point = shot.positions[member.id] {
            let pos = shot.screen(point)
            if let roomSeat {
              let seat = shot.appearance(member)
              let at = shot.screen(point.moved(0, seat.lift + shot.size * 0.51))
              let own = member.id == roomSeat
              let color = own ? Color.sand : scene.thinkingSeat == member.id ? .ice : seat.active ? shot.tint : .white
              let limit = d * (scene.people.count > 8 ? 0.154 : 0.207)
              HStack(spacing: 2) {
                if member.sheriff { Image(systemName: "crown.fill") }
                Text(member.name).lineLimit(1).minimumScaleFactor(0.76)
                  .accessibilityIdentifier("council-name-" + member.id)
                if own {
                  Text(tr("我", "Me")).font(.system(size: 11, weight: .bold))
                    .foregroundStyle(.black).padding(.horizontal, 2)
                    .background(Color.sand, in: RoundedRectangle(cornerRadius: 3))
                }
              }
              .font(.system(size: min(14, max(10, d * (scene.people.count > 8 ? 0.03 : 0.037))), weight: .bold))
              .foregroundStyle(color).padding(.horizontal, 4).padding(.vertical, 1)
              .background(.black.opacity(0.87), in: RoundedRectangle(cornerRadius: 5))
              .overlay(RoundedRectangle(cornerRadius: 5).stroke(color.opacity(0.55), lineWidth: 0.7))
              .frame(width: limit).opacity(member.alive ? 1 : 0.74)
              .position(x: w / 2 + (at.x - 500) * d / 1000, y: h / 2 + (at.y - 500) * d / 1000)
              .allowsHitTesting(false)
            }
            if shot.focus < 0.3 || member.id == shot.beat.source {
              Button {
                inspect(member.id)
              } label: {
                Color.clear.frame(
                  width: max(44, shot.size * d / 1000), height: max(44, shot.size * d / 830)
                ).contentShape(Rectangle())
              }.accessibilityLabel(member.name + " " + gameText(member.role)).accessibilityIdentifier(
                "seat-" + member.id
              )
              .position(x: w / 2 + (pos.x - 500) * d / 1000, y: h / 2 + (pos.y - 500) * d / 1000)
            }
          }
        }
        if let key = scene.thinkingSeat, let thinkingSince,
          let point = shot.thinkingAnchor(in: geo.size) {
          ThinkingPulseBadge(startedAt: thinkingSince.timeIntervalSince1970, compact: true, cool: true)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(tr("\(scene.name(key)) 正在思考", "\(scene.name(key)) is thinking"))
            .accessibilityIdentifier("council-thinking-" + key)
            .position(point)
            .allowsHitTesting(false)
        }
        if scene.beat.transition && !director.stillFrame {
          CouncilSky(shot: shot).allowsHitTesting(false)
        }
        if !scene.beat.transition || director.stillFrame || progress > 0.55 {
          VStack {
            HStack(spacing: 5) {
              let daylight = scene.beat.transition ? scene.beat.kind == .dawn : scene.isDay
              let phase =
                scene.beat.night
                ? "黑夜行动"
                : scene.beat.kind == .dawn || scene.beat.kind == .speech ? "白天发言" : scene.beat.title
              Image(
                systemName: scene.waiting ? "person.2" : voting
                  ? "checkmark.seal" : daylight ? "sun.max.fill" : "moon.stars.fill"
              ).foregroundStyle(shot.tint)
              Text(scene.waiting ? scene.heading
                : CouncilText.round(scene.beat.day, night: !daylight) + " · " + gameText(phase)).lineLimit(1)
                .minimumScaleFactor(0.68)
                .foregroundStyle(shot.tint).accessibilityLabel(scene.heading)
                .accessibilityIdentifier("council-phase")
              Spacer()
              if !scene.waiting {
                Label(
                  "\(scene.people.filter(\.alive).count) / \(scene.people.count)",
                  systemImage: "person.2"
                ).fixedSize()
              }
              if director.stillFrame || !scene.beat.transition {
                Color.clear.frame(
                  width: scene.people.allSatisfy { !$0.role.isEmpty } && scene.beat.kind != .finish
                    ? 144 : 0, height: 1)
              }
            }.font(.system(size: 12, weight: .bold)).padding(.horizontal, 12).padding(.top, 9)
            Spacer()
            if scene.beat.kind != .opening {
              // The action itself is drawn in Canvas. This is its VoiceOver counterpart.
              Color.clear.frame(height: 1).accessibilityRepresentation {
                Text(scene.path).accessibilityIdentifier("council-action")
                if !scene.narration.isEmpty {
                  Text(scene.narration).accessibilityIdentifier("council-narration")
                }
              }
            }
          }
        }
      }.frame(width: w, height: h).clipped()
    }
  }
}

extension CouncilShot {
  // Anchor on the inside of the seat ring, away from neighbouring portraits.
  // The upper seats need room for the player's name and any visible role.
  func thinkingAnchor(in viewport: CGSize) -> CGPoint? {
    guard let key = scene.thinkingSeat, let point = positions[key],
      let member = scene.person(key) else { return nil }
    let seat = appearance(member)
    let projected = screen(point.moved(0, seat.lift))
    let unit = min(viewport.width, viewport.height) / 1000
    let side = size * scale * unit
    let x = viewport.width / 2 + (projected.x - 500) * unit
    let y = viewport.height / 2 + (projected.y - 500) * unit
    let middle = viewport.width / 2
    let titleY = viewport.height / 2 + (center.y - 526) * unit
    var badgeX = x
    var badgeY: CGFloat
    if abs(point.y - 510) > 200 {
      let below = point.y < center.y
      // Clear the whole row before avoiding the adjacent seats horizontally.
      let gap = below ? side * (member.role.isEmpty ? 0.75 : 0.94) + 12 : side * 0.7 + 12
      badgeY = y + (below ? gap : -gap)
    } else {
      let offset = side * 0.41 + 47
      badgeX += point.x < center.x ? offset : -offset
      badgeY = y < titleY ? min(y, titleY - 22) : max(y, titleY + 22)
    }
    // On small tables, nudge the capsule inward past the next portrait.
    let clearance = side * 0.46 + 48
    for (other, position) in positions where other != key {
      let neighbor = screen(position)
      let otherY = viewport.height / 2 + (neighbor.y - 500) * unit
      guard abs(badgeY - otherY) < side * 0.7 + 10 else { continue }
      let otherX = middle + (neighbor.x - 500) * unit
      if otherX < middle { badgeX = max(badgeX, otherX + clearance) }
      else { badgeX = min(badgeX, otherX - clearance) }
    }
    return CGPoint(x: badgeX, y: badgeY)
  }

  func draw(_ context: inout GraphicsContext) {
    let day =
      beat.kind == .dawn && beat.transition
      ? Self.smooth(0.2, 0.64, p)
      : beat.kind == .dusk ? 1 - Self.smooth(0.18, 0.7, p) : scene.isDay ? 1.0 : 0.0
    var sky = context
    sky.blendMode = .plusLighter
    let sunlight = Color(rgb: 0xffdf93)
    sky.fill(
      Path(CGRect(x: -1200, y: 0, width: 3400, height: 1000)),
      with: .linearGradient(
        Gradient(colors: [sunlight.opacity(0.15 * day), sunlight.opacity(0.025 * day)]),
        startPoint: CGPoint(x: 500, y: 0), endPoint: CGPoint(x: 500, y: 780)))
    if scene.isDay && !beat.kind.ballot && beat.kind != .tally {
      glow(&sky, CGPoint(x: 500, y: 160), 305, sunlight, 0.32)
    }
    if beat.kind == .dawn || beat.kind == .dusk {
      let shine = reduced ? 0.0 : sin(.pi * p)
      glow(
        &sky, CGPoint(x: 500, y: 370 - day * 190), 470, day > 0.35 ? sunlight : ink, shine * 0.67)
    }
    var world = context
    world.translateBy(x: offset.x, y: offset.y)
    world.scaleBy(x: scale, y: scale)
    var wide = world
    wide.opacity = 1 - Self.smooth(0, 0.65, focus)
    if wide.opacity > 0 {
      table(&wide)
      for m in scene.people where m.id != beat.source { seat(&wide, m) }
    }
    if focus > 0 {
      var backdrop = context
      backdrop.opacity = focus
      backdrop.fill(
        Path(CGRect(x: -1200, y: 0, width: 3400, height: 1000)),
        with: .color(Color(rgb: 0x090b17).opacity(0.64)))
      glow(&backdrop, CGPoint(x: 200, y: 460), 555, ink, 0.35)
      seal(&backdrop, CGPoint(x: 220, y: 415), 310, alpha: 0.8)
    }
    if let m = scene.person(beat.source) { seat(&world, m) }
  }

  func foreground(_ context: inout GraphicsContext, drawNames: Bool = true) {
    var wide = context
    wide.translateBy(x: offset.x, y: offset.y)
    wide.scaleBy(x: scale, y: scale)
    wide.opacity = 1 - Self.smooth(0, 0.65, focus)
    if focus < 0.6 && scene.thinkingSeat == nil { ritual(&wide) }
    if focus < 0.34 {
      for m in scene.people { seatLabel(&wide, m, drawName: drawNames) }
    }
    if focus > 0.46 {
      var close = context
      close.opacity = Self.smooth(0.46, 1, focus)
      closeUp(&close)
    }
    embers(&context)
  }
  func table(_ ctx: inout GraphicsContext) {
    var discLayer = ctx
    discLayer.translateBy(x: center.x, y: center.y)
    discLayer.scaleBy(x: 1.12, y: 0.93)
    discLayer.translateBy(x: -center.x, y: -center.y)
    let circle = disc(center, 319)
    discLayer.fill(
      circle,
      with: .radialGradient(
        Gradient(colors: [Color(rgb: 0x202338), Color(rgb: 0x0e0f1f), Color(rgb: 0x080812)]),
        center: center, startRadius: 0, endRadius: 319))
    for (r, w) in [(332.0, 1.2), (319, 4), (305, 1.5), (284, 2)] {
      discLayer.stroke(disc(center, r), with: .color(Color.sand.opacity(0.65)), lineWidth: w)
    }
    discLayer.stroke(
      disc(center, 220), with: .color(Color.sand.opacity(0.24)),
      style: StrokeStyle(lineWidth: 16, dash: [1.5, 15.7]))
    if scene.waiting {
      ctx.draw(Image(systemName: "person.2"), in: CGRect(x: 469, y: center.y - 102, width: 62, height: 46))
      label(&ctx, tr("选人", "Lineup"), center, 46, .sand)
      label(&ctx, scene.composition, center.moved(0, 60), 33, .dim)
      return
    }
    if scene.thinkingSeat != nil {
      // Keep the inner ring clear for the timer, including the lower seats.
      label(&ctx, "白天发言", center.moved(0, -26), 36, .sand)
      return
    }
    if beat.kind == .opening || beat.kind == .phase || beat.kind == .dawn || beat.kind == .dusk
      || beat.kind == .finish
    {
      let text =
        beat.kind == .opening || beat.kind == .dusk
        ? "黑夜行动"
        : beat.kind == .dawn && scene.landed
          ? "白天发言"
          : scene.landed && !beat.outcome.isEmpty ? beat.outcome : beat.title
      let header =
        beat.kind == .finish && scene.landed
        ? "F I N A L" : String(format: scene.isDay ? "D A Y   %02d" : "N I G H T   %02d", beat.day)
      let icon = beat.kind == .finish ? "crown.fill" : scene.isDay ? "sun.max.fill" : "moon.stars"
      ctx.draw(
        Image(systemName: icon), in: CGRect(x: 475, y: center.y - 136, width: 50, height: 50))
      label(&ctx, header, center.moved(0, -55), 27, tint)
      label(&ctx, text, center.moved(0, 3), text.count > 6 ? 35 : 45, .sand)
      let line = beat.kind == .finish && scene.landed ? gameText(beat.text) : scene.composition
      label(&ctx, line, center.moved(0, 68), 28, .dim)
    } else if beat.kind == .speech || beat.kind == .farewell {
      let wave = beat.kind == .farewell ? "遗言" : beat.title
      label(&ctx, wave, center.moved(0, -47), 37, .sand)
      for i in -8...8 {
        let half = (12 + abs(sin(0.87 * Double(i) + p * 32)) * 41) * (1 - abs(Double(i)) / 12)
        let x = Double(i) * 13
        stroke(&ctx, center.moved(x, 41 - half), center.moved(x, 41 + half), tint, 6, 0.9)
      }
    }
  }
  struct Appearance {
    let cue: StageCue
    let lift, opacity: Double
    let alive, active: Bool
  }

  func appearance(_ m: CouncilScene.Member) -> Appearance {
    let speaker = !scene.resting && m.id == beat.source
    let recipient =
      !scene.resting && beat.targets.contains(m.id) && (scene.landed || beat.kind != .dawn && beat.kind != .tally)
    let thinking = scene.thinkingSeat == m.id
    let active = thinking || speaker || recipient
    let alive =
      m.alive || (recipient && hitTime < 0.24)
      || (speaker && [.hunter, .farewell, .badge].contains(beat.kind))
    let reaction = recipient && scene.landed && [.wolf, .poison, .hunter, .tally, .dawn].contains(beat.kind)
    let speaking = speaker && (scene.hasPublicSpeech || (scene.landed && beat.kind == .farewell))
    let mood: DuelPortrait.Mood
    if !alive || (speaker && beat.kind == .farewell) {
      mood = .loss
    } else if thinking {
      mood = .thinking
    } else if reaction {
      mood = .hit
    } else if speaker {
      mood = speaking ? .speaking : .thinking
    } else if recipient && beat.kind == .heal && scene.landed {
      mood = .clear
    } else {
      mood = .idle
    }
    let fade = speaker ? 1 : 1 - Self.smooth(0, 0.65, focus)
    let lit = active || (scene.thinkingSeat == nil && (scene.resting || beat.source.isEmpty))
    let opacity = alive ? (lit ? 1.0 : 0.72) : 0.35
    let cue = StageCue(mood: mood, line: speaking ? beat.text : "", turn: beat.cutoff,
      budget: beat.duration - beat.cueTime, flipped: (positions[m.id]?.x ?? 500) > 500,
      exchange: scene.exchange(for: m, closeUp: false))
    return Appearance(cue: cue, lift: thinking ? -9 : speaker ? -speakerLift : 0, opacity: fade * opacity,
      alive: alive, active: active)
  }

  private func seat(_ ctx: inout GraphicsContext, _ m: CouncilScene.Member) {
    let seat = appearance(m)
    guard seat.active, seat.alive, focus < 0.85, let at = positions[m.id] else { return }
    let pos = at.moved(0, seat.lift)
    if scene.thinkingSeat == m.id {
      glow(&ctx, pos, size * 0.86, .ice, 0.62)
      ctx.stroke(disc(pos, size * 0.54), with: .color(Color.ice.opacity(0.92)), lineWidth: 4)
      return
    }
    glow(&ctx, pos, size * 0.9, ink, 0.38)
    let ring = Path(
      ellipseIn: CGRect(
        x: pos.x - size * 0.55, y: pos.y + size * 0.34, width: size * 1.1, height: size * 0.26))
    ctx.stroke(ring, with: .color(tint), lineWidth: 4)
  }

  private var speakerLift: Double {
    (6 + (reduced ? 0 : 3 * sin(p * Double.pi * 5))) * (1 - focus)
  }
  private func seatLabel(_ ctx: inout GraphicsContext, _ m: CouncilScene.Member, drawName: Bool) {
    guard let at = positions[m.id] else { return }
    let seat = appearance(m)
    let speaker = !scene.resting && m.id == beat.source
    let active = seat.active
    let pos = at.moved(0, seat.lift)
    var c = ctx
    c.opacity *= m.alive || active ? 1 : 0.68
    c.opacity *= (1 - Self.smooth(0.0, 0.34, focus))
    let point = pos.moved(0, size * 0.51)
    let name = (m.sheriff ? "♛ " : "") + m.name
    let fs = min(size * 0.221, 33.0)
    let caption = gameText(m.role)
    if !m.alive && !speaker {
      pill(&c, m.cause, pos.moved(size * 0.43, 0), fs * 0.82, Color(rgb: 0xff928c))
    }
    if drawName {
      nameplate(&c, name, point, fs, scene.thinkingSeat == m.id ? .ice : active ? tint : .white, pill: true)
    }
    if !caption.isEmpty {
      nameplate(&c, caption, point.moved(0, fs + 10), fs * 0.81, m.color, pill: false)
    }
    if beat.kind == .tally {
      if scene.total(m.id) > 0 {
        pill(&c, scene.tally(m.id), pos.moved(0, -size * 0.55), 26, .sand)
      }
    }
  }
  func portrait(
    _ ctx: inout GraphicsContext, _ m: CouncilScene.Member, _ pose: Int, at point: CGPoint,
    size: Double
  ) {
    let tile = [0, 4, 12, 8, 10, 13][pose]
    let image = DuelCast.frame(m.illustration, tile: tile)
    if let img = image ?? Cast.portrait(m.illustration, pose) {
      let w = size * 1.12 * img.size.width / img.size.height
      ctx.draw(
        Image(uiImage: img),
        in: CGRect(x: point.x - w / 2, y: point.y - size * 0.56, width: w, height: size * 1.12))
    } else {
      ctx.draw(
        Image(systemName: "person.crop.circle.fill"),
        in: CGRect(
          x: point.x - size * 0.38, y: point.y - size * 0.38, width: size * 0.76,
          height: size * 0.76))
    }
  }
  func closeUp(_ ctx: inout GraphicsContext) {
    guard let hero = scene.person(beat.source) else { return }
    ctx.fill(
      Path(CGRect(x: 0, y: 590, width: 1000, height: 410)),
      with: .linearGradient(
        Gradient(colors: [.clear, Color(rgb: 0x090b17), Color(rgb: 0x090b17)]),
        startPoint: CGPoint(x: 0, y: 590), endPoint: CGPoint(x: 0, y: 1000)))
    nameplate(&ctx, hero.name, CGPoint(x: 242, y: 820), 56, .white, pill: false)
    label(&ctx, hero.role.isEmpty ? "发言席" : hero.role, CGPoint(x: 242, y: 893), 34, tint)
    let at = CGPoint(x: 758, y: 410)
    if let other = scene.person(beat.target), hero.id != other.id {
      glow(&ctx, at, 235, ink, 0.42)
      ctx.stroke(disc(at, 146), with: .color(tint.opacity(0.78)), lineWidth: 3)
      var pair = ctx
      pair.clip(to: disc(at, 142))
      let reaction = [.wolf, .hunter, .poison].contains(beat.kind) ? 4 : beat.kind == .heal ? 2 : 0
      portrait(&pair, other, reaction, at: at.moved(0, 30), size: 320)
      nameplate(&ctx, other.name, at.moved(0, 198), 46, .white, pill: false)
      stroke(&ctx, CGPoint(x: 453, y: 410), CGPoint(x: 598, y: 410), tint, 4, 0.88)
      arrow(&ctx, CGPoint(x: 600, y: 410), 0, tint)
    } else if let n = beat.kind.emblem {
      emblem(&ctx, n, at, 232)
    } else {
      glow(&ctx, at, 204, ink, 0.32)
      seal(&ctx, at, 142, alpha: 0.74)
      for i in -6...6 {
        let h = (18 + abs(sin(0.87 * Double(i) + p * 40)) * 61) * (1 - abs(Double(i)) / 9)
        stroke(&ctx, at.moved(Double(i) * 15, -h), at.moved(Double(i) * 15, h), tint, 8, 0.92)
      }
    }
    label(&ctx, beat.title, CGPoint(x: 755, y: 187), 36, tint)
    let verdict = beat.kind == .speech ? (beat.target.isEmpty ? "发言中" : beat.outcome) : scene.result
    if !verdict.isEmpty {
      pill(
        &ctx, verdict, CGPoint(x: 756, y: 710), 46, beat.outcome == "狼人" ? Color(rgb: 0xff968e) : tint)
    }
  }
}
