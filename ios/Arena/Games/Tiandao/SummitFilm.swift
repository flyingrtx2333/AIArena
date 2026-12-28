import AVFoundation
import SwiftUI

// The existing web cutscene depicts one exact cast and outcome. Other
// encounters always use the real seats on the native map.
struct SummitFilm: UIViewRepresentable {
  let s: Spectator
  static func matches(_ frame: Field, models: [String]) -> Bool {
    let events = frame["events"].rows
    let state = frame["state"]
    let seats = state["seats"].strings
    func brand(_ seat: String) -> String? {
      guard let i = seats.firstIndex(of: seat), models.indices.contains(i) else { return nil }
      return Cast.brand(models[i])
    }
    guard !events.contains(where: { $0["type"].text == "ascend" }),
      let stop = events.first(where: { $0["type"].text == "interrupt" }),
      let enemy = events.first(where: {
        $0["type"].text == "fight" && $0["target"].text == stop["seat"].text && $0["success"].flag
      }),
      state["players"][stop["seat"].text]["location"].text == "天门",
      brand(stop["seat"].text) == "openai",
      let betrayal = events.first(where: {
        $0["type"].text == "betray" && $0["target"].text == stop["seat"].text
      }),
      brand(betrayal["seat"].text) == "claude",
      enemy["group"].strings.contains(betrayal["seat"].text), enemy["group"].strings.count == 3
    else { return false }
    return Set(enemy["group"].strings.compactMap(brand)) == ["claude", "gemini", "deepseek"]
  }

  final class Screen: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    let movie = AVPlayer()
    var videoLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    var lastSync = -1.0
  }
  func makeUIView(context: Context) -> Screen {
    let v = Screen()
    v.videoLayer.player = v.movie
    v.videoLayer.videoGravity = .resizeAspect
    if let url = Bundle.main.url(forResource: "betrayal", withExtension: "mp4") {
      v.movie.replaceCurrentItem(with: AVPlayerItem(url: url))
    }
    return v
  }
  func updateUIView(_ v: Screen, context: Context) {
    v.movie.isMuted = !s.library.sound
    let t = s.round.progress * s.round.duration
    let rate: Float = s.playing && !s.busy && !s.suspended ? Float(min(2, s.speed)) : 0
    if v.movie.currentItem?.status == .failed {
      v.movie.pause()
      return
    }
    if v.lastSync < 0
      || (abs(v.movie.currentTime().seconds - t) > 0.22 && abs(t - v.lastSync) > 0.38)
    {
      v.movie.seek(
        to: CMTime(seconds: t, preferredTimescale: 600), toleranceBefore: .zero,
        toleranceAfter: .zero)
      v.lastSync = t
    }
    if v.movie.rate != rate { v.movie.rate = rate }
  }
  static func dismantleUIView(_ view: Screen, coordinator: ()) {
    view.movie.pause()
    view.movie.replaceCurrentItem(with: nil)
  }
}

struct RealmEffects: View {
  let s: Spectator
  let anchors: Field
  var body: some View {
    let t = s.progress
    let events = s.round.events
    let players = s.state["players"]
    let old = s.round.before["players"]
    Canvas { ctx, size in
      func point(_ location: String) -> CGPoint {
        let loc = anchors[location]
        return CGPoint(x: loc[0].double * size.width, y: (loc[1].double - 0.09) * size.height)
      }
      guard !s.reducedMotion && t < 1 else { return }
      let rain = s.state["weather"].text.contains("雨")
      for i in 0..<(rain ? 90 : 24) {
        let seed = Double(i) * 0.61803
        let f = (seed + t * (rain ? 3 : 1)).truncatingRemainder(dividingBy: 1)
        let x = Double(i * 37 % 103) / 103 * size.width
        if rain {
          let p = CGPoint(x: x - 20 * f, y: f * size.height)
          ctx.ray(p, p.shifted(-1, 11), .cyan.opacity(0.42), 1)
        } else {
          let p = CGPoint(x: x + 10 * sin(f * .pi * 2), y: (1 - f) * size.height)
          ctx.halo(p, 4, Color.sand.opacity(sin(f * .pi) * 0.78))
        }
      }
      for seat in s.seats {
        let a = old[seat]["location"].text
        let b = players[seat]["location"].text
        guard a != b, anchors[a].exists, anchors[b].exists else { continue }
        let start = point(a)
        let end = point(b)
        let u = ramp(t, 0.02, 0.33)
        let pt = start.toward(end, u).shifted(0, -24 * sin(u * .pi))
        ctx.ray(start, pt, Color.seat(seat).opacity(0.7 * (1 - u)), 2)
        ctx.halo(pt, 19 * sin(u * .pi), .white)
      }
      // Several lines can resolve at the same site. Keep all rays, but show a
      // single burst and the decisive action for that location.
      var resolved = Set<String>()
      let major = ["ascend", "interrupt", "thunder", "betray", "fight", "realm"]
      let ordered = events.sorted {
        (major.firstIndex(of: $0["type"].text) ?? major.count)
          < (major.firstIndex(of: $1["type"].text) ?? major.count)
      }
      for e in ordered {
        let kind = e["type"].text
        let seat = e["seat"].text
        let to = e["target"].text.isEmpty ? seat : e["target"].text
        let loc = players[to]["location"].text
        guard anchors[loc].exists else { continue }
        let dest = point(loc)
        let color: Color =
          ["fight", "betray", "slay", "interrupt", "fall"].contains(kind) ? .orange : .lagoon
        let u = ramp(t, 0.24, 0.57)
        if kind == "fight" || kind == "betray" {
          let attackers = e["group"].strings.isEmpty ? [seat] : e["group"].strings
          for (i, who) in attackers.enumerated() {
            var a = point(old[who]["location"].text)
            if hypot(a.x - dest.x, a.y - dest.y) < 30 { a = dest.shifted(Double(i - 1) * 80, 100) }
            let head = a.toward(dest, u).shifted(0, -30 * sin(u * .pi))
            ctx.ray(a.toward(head, u * 0.84), head, color.opacity(sin(u * .pi)), 4)
            ctx.halo(head, 16 * sin(u * .pi), .white)
          }
        }
        if ["interrupt", "ascend", "thunder"].contains(kind) {
          var last = dest.shifted(-30, -150)
          for i in 1...10 {
            let next = dest.shifted(
              i == 10 ? 0 : sin(Double(i * 21) + t * 39) * 13, Double(i - 10) * 15)
            ctx.ray(last, next, Color.cyan.opacity(0.9 * sin(u * .pi)), 4)
            ctx.ray(last, next, Color.white.opacity(sin(u * .pi)), 1.5)
            last = next
          }
        }
        guard resolved.insert(loc).inserted else { continue }
        let impact = ramp(t, 0.48, 0.93)
        ctx.burst(dest, color, radius: kind == "fight" ? 92 : 49, time: impact)
        if impact > 0 && impact < 1 {
          let label =
            e["item"].text.isEmpty
            ? [
              "realm": players[seat]["realm"].text, "brew": "炼丹", "train": "静修", "gather": "采集",
              "ally": "结盟", "fight": "斗法", "ascend": "飞升", "betray": "背盟", "interrupt": "破阵",
            ][kind] : e["item"].text
          if let label {
            ctx.draw(
              Text(gameText(label)).font(.headline.bold()).foregroundColor(.white),
              at: dest.shifted(0, -38 - 18 * impact))
          }
        }
      }
    }.allowsHitTesting(false)
  }
}
