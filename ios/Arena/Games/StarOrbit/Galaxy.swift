import SwiftUI

struct GalaxyView: View {
  let s: Spectator
  @State private var tab = 0
  @State private var yaw = 0.0
  @State private var pitch = 0.32
  @State private var zoom = 1.0
  @State private var picked: Int?
  @State private var labels = true
  @State private var routes = true
  @GestureState private var drag = CGSize.zero
  @GestureState private var scale = 1.0
  var stars: [Field] { s.state["stars"].rows }
  var ships: [Field] { s.state["ships"].rows }
  var body: some View {
    ZStack {
      GeometryReader { g in
        Image(uiImage: UIImage(named: "deep.png") ?? UIImage()).resizable().scaledToFill().opacity(
          0.52
        ).frame(width: g.size.width, height: g.size.height).clipped()
      }
      VStack(spacing: 0) {
        HStack(spacing: 0) {
          ForEach(0..<5, id: \.self) { i in
            Button(
              [gameText("星图"), gameText("排行"), gameText("外交"), gameText("战报"), gameText("对局")][i]
            ) { tab = i }.font(.subheadline.bold())
              .foregroundStyle(tab == i ? Color.sand : .white).frame(width: 58, height: 38)
              .background(tab == i ? Color.sand.opacity(0.1) : .clear)
              .overlay(alignment: .bottom) {
                if tab == i { Rectangle().fill(Color.sand).frame(height: 2) }
              }
              .accessibilityIdentifier("orbit-tab-\(i)")
          }
        }
        if tab == 0 {
          GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height
            let a = yaw + drag.width / 112
            let b = min(1.24, max(-1.24, pitch + drag.height / 145))
            let radius = stars.map { hypot($0["p"][0].double, $0["p"][2].double) }.max() ?? 1
            let unit = min(w, h) * 0.44 * max(0.5, min(4.0, zoom * scale)) / max(radius, 1)
            let points = stars.map { star in
              let p = star["p"]
              let x = p[0].double
              let z = p[2].double
              return CGPoint(
                x: w / 2 + (x * cos(a) - z * sin(a)) * unit,
                y: h / 2 + ((x * sin(a) + z * cos(a)) * cos(b) - p[1].double * sin(b)) * unit)
            }
            let action = s.round.events
            let focus = ["battle", "claim", "anomaly", "move", "war", "ally", "treaty", "build"]
              .compactMap { kind in action.first(where: { $0["kind"].text == kind }) }.first
            let index = focus?["at"].exists == true ? focus?["at"].int ?? -1 : -1
            let target =
              points.indices.contains(index) ? points[index] : CGPoint(x: w / 2, y: h / 2)
            let push =
              s.directed && points.indices.contains(index) && zoom == 1 && scale == 1
                && drag == .zero && picked == nil ? sin(ramp(s.progress, 0.02, 0.99) * .pi) : 0
            ZStack {
              Image(uiImage: UIImage(named: "spiral.webp") ?? UIImage()).resizable().frame(
                width: unit * radius * 3.3, height: unit * radius * 3.3
              )
              .rotationEffect(.radians(a)).scaleEffect(x: 1, y: cos(b)).blendMode(.screen).opacity(
                0.84
              )
              .position(x: w / 2, y: h / 2)
              chart(points, unit)
              FleetAction(events: action, points: points, t: s.progress)
            }.frame(width: w, height: h)
              .scaleEffect(
                1 + push * 0.56, anchor: UnitPoint(x: target.x / max(1, w), y: target.y / max(1, h))
              )
              .offset(x: (w / 2 - target.x) * push, y: (h / 2 - target.y) * push)
              .frame(width: w, height: h).clipped().contentShape(Rectangle())
              .overlay(alignment: .top) {
                if let focus, s.progress > 0.12, s.progress < 1 {
                  let beforeImpact = focus["kind"].text == "battle" && s.progress < 0.65
                  let caption =
                    beforeImpact
                    ? focus["participants"].strings.map(s.name).joined(separator: "  ×  ")
                    : focus["text"].text
                  Text(caption).font(.caption.bold()).padding(9).background(
                    .black.opacity(0.76), in: Capsule()
                  )
                  .padding(8).allowsHitTesting(false)
                }
              }
              .gesture(
                DragGesture(minimumDistance: 4).updating($drag) { v, d, _ in d = v.translation }
                  .onEnded { v in
                    yaw += v.translation.width / 112
                    pitch = min(1.24, max(-1.24, pitch + v.translation.height / 145))
                  }
              ).simultaneousGesture(
                MagnifyGesture().updating($scale) { v, d, _ in d = v.magnification }.onEnded { v in
                  zoom = min(4, max(0.5, zoom * v.magnification))
                }
              )
              .onTapGesture { p in
                let actual = target.toward(
                  p.shifted((target.x - w / 2) * push, (target.y - h / 2) * push),
                  1 / (1 + push * 0.56))
                let distances = points.map { hypot(actual.x - $0.x, actual.y - $0.y) }
                if let d = distances.min(), d < 34 {
                  picked = distances.firstIndex(of: d)
                  s.playing = false
                } else {
                  picked = nil
                }
              }
          }
          if let i = picked, stars.indices.contains(i) {
            let star = stars[i]
            HStack {
              VStack(alignment: .leading) {
                Text(star["name"].text + " · " + star["kind"].text).bold()
                Text(
                  tr(
                    "驻防 \(star["guard"].int)   舰船 \(ships.filter{$0["at"].int==i}.count)   产出 ",
                    "Guard \(star["guard"].int)   Ships \(ships.filter{$0["at"].int==i}.count)   Output "
                  )
                    + star["prod"].numbers.map(String.init).joined(separator: " / ")
                ).font(.caption)
              }
              Spacer()
              StageButton("xmark", gameText("关闭")) { picked = nil }
            }.padding(.horizontal, 13).background(.ultraThinMaterial)
          }
          HStack {
            Text("\(String(2200+s.position/12)).\(String(format:"%02d",s.position%12+1)).01").mono(
              14)
            Spacer()
            StageButton(labels ? "eye" : "eye.slash", gameText("星名")) { labels.toggle() }
            StageButton("point.3.connected.trianglepath.dotted", gameText("航路")) { routes.toggle() }
            StageButton("plus.magnifyingglass", gameText("放大")) { zoom = min(4, zoom * 1.4) }
            StageButton("scope", gameText("复位")) {
              yaw = 0
              pitch = 0.32
              zoom = 1
              picked = nil
            }
          }.padding(.horizontal, 12).background(Color(rgb: 0x091322))
        } else {
          reports
        }
      }
    }.clipped()
  }
  func chart(_ points: [CGPoint], _ k: CGFloat) -> some View {
    let systems = stars
    let fleet = s.progress < 0.48 && s.round.before.exists ? s.round.before["ships"].rows : ships
    return Canvas { ctx, _ in
      for i in points.indices {
        let p = points[i]
        let star = systems[i]
        let owner =
          s.progress < 0.73 && s.round.before.exists
          ? s.round.before["stars"][i]["owner"].text : star["owner"].text
        if !owner.isEmpty {
          let r = k * 2.65
          let area = Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
          ctx.fill(
            area,
            with: .radialGradient(
              Gradient(colors: [Color.seat(owner).opacity(0.4), .clear]), center: p, startRadius: 1,
              endRadius: max(2, r)))
          ctx.stroke(
            area, with: .color(Color.seat(owner).opacity(0.34)),
            style: StrokeStyle(lineWidth: 0.6, dash: [2, 3]))
        }
        if routes {
          for j in star["links"].numbers where points.indices.contains(j) && i < j {
            var line = Path()
            line.move(to: p)
            line.addLine(to: points[j])
            ctx.stroke(line, with: .color(.white.opacity(0.29)), lineWidth: 0.55)
          }
        }
      }
      for i in points.indices {
        let p = points[i]
        let star = systems[i]
        let owner =
          s.progress < 0.73 && s.round.before.exists
          ? s.round.before["stars"][i]["owner"].text : star["owner"].text
        let color: Color = i == 0 ? .sand : owner.isEmpty ? .white : .seat(owner)
        let r: CGFloat = i == 0 || picked == i ? 6 : 2.5
        let disc = Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
        ctx.fill(disc, with: .color(i == 0 ? .black : .white))
        ctx.stroke(disc, with: .color(color), lineWidth: i == 0 ? 2 : 1)
        for (n, ship) in fleet.filter({ $0["at"].int == star["id"].int }).prefix(6).enumerated() {
          ctx.draw(
            Text("▴").font(.system(size: 8)).foregroundColor(.seat(ship["of"].text)),
            at: CGPoint(x: p.x + CGFloat(n) * 4 - 4, y: p.y + 7))
        }
        let capital = !owner.isEmpty && s.state["nations"][owner]["home"].int == i
        if labels && (capital || i == 0 || i % 2 == 0 || k > 17) {
          let name = capital ? s.state["nations"][owner]["nick"].text : star["name"].text
          ctx.draw(
            Text(name).font(.system(size: capital ? 13 : 9, weight: capital ? .bold : .medium))
              .foregroundColor(capital ? color : .white), at: CGPoint(x: p.x, y: p.y - 12))
        }
      }
    }
  }
  var reports: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 13) {
        if tab == 1 || tab == 4 {
          ForEach(s.seats, id: \.self) { seat in
            let n = s.state["nations"][seat]
            VStack(alignment: .leading, spacing: 9) {
              Text(seat + " · " + n["name"].text).foregroundStyle(Color.seat(seat)).bold()
              Text(
                tr(
                  "星系 \(stars.filter{$0["owner"].text==seat}.count)     舰船 \(ships.filter{$0["of"].text==seat}.count)     储备 ",
                  "Stars \(stars.filter{$0["owner"].text==seat}.count)     Ships \(ships.filter{$0["of"].text==seat}.count)     Reserve "
                )
                  + n["bank"].numbers.map(String.init).joined(separator: " / ")
              ).font(.caption)
              if tab == 4 { Text(n["plan"].text).font(.subheadline) }
            }.padding(14).frame(maxWidth: .infinity, alignment: .leading).background(
              .thinMaterial, in: RoundedRectangle(cornerRadius: 12))
          }
        } else {
          if tab == 2 {
            Text(tr("同盟   ", "Allies   ") + s.state["allies"].strings.joined(separator: "   "))
            Text(tr("交战   ", "Wars   ") + s.state["wars"].strings.joined(separator: "   "))
              .foregroundStyle(
                .orange)
          }
          ForEach(Array(s.state["events"].rows.enumerated()), id: \.offset) { _, e in
            if tab == 3 || ["offer", "mail", "treaty", "war", "ally"].contains(e["kind"].text) {
              Text(e["text"].text).font(.subheadline)
              Divider()
            }
          }
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(15)
    }
  }
}
