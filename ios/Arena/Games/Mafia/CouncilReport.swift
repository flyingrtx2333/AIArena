import SwiftUI

struct CouncilReport: View {
  let s: Spectator
  let scene: CouncilScene
  let close: () -> Void
  @State private var events = false
  @State private var picks = [CouncilFinding]()
  private var rounds: [CouncilRound] { CouncilRound.history(scene, s.nodes) }
  var body: some View {
    VStack(spacing: 0) {
      HStack {
        VStack(alignment: .leading, spacing: 6) {
          Text("终局复盘   #\(s.match?.id ?? 0)   ·   \(scene.people.count) 人局").font(.caption)
          Label(scene.result, systemImage: "crown").foregroundStyle(Color.sand)
            .font(.system(size: 25, weight: .bold, design: .serif))
          Text("第 \(scene.beat.day) 天 · \(scene.beat.text)").font(.subheadline)
        }
        Spacer()
        StageButton("xmark", "关闭", close).accessibilityIdentifier("council-report-close")
      }.padding(16)
        .background {
          GeometryReader { g in
            Image(uiImage: UIImage(named: "hall.webp") ?? UIImage()).resizable().scaledToFill()
              .frame(width: g.size.width, height: g.size.height).clipped()
              .overlay(
                LinearGradient(
                  colors: [Color(rgb: 0x2c1825), .black.opacity(0.23)], startPoint: .leading,
                  endPoint: .trailing))
          }
        }
      HStack(spacing: 0) {
        ForEach([false, true], id: \.self) { page in
          Button {
            events = page
          } label: {
            Label(page ? "关键回合" : "身份揭晓", systemImage: page ? "clock.arrow.circlepath" : "person.2")
              .font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 42)
              .foregroundStyle(page == events ? Color.sand : .dim)
              .overlay(alignment: .bottom) {
                if page == events { Rectangle().fill(Color.sand).frame(height: 2) }
              }
          }.accessibilityIdentifier(page ? "council-key" : "council-roles")
        }
      }
      Divider()
      ScrollView {
        VStack(alignment: .leading, spacing: 6) {
          if events {
            timeline
          } else {
            group(true)
            group(false)
          }
        }.padding(12)
      }.id(events)
      Divider()
      HStack(spacing: 8) {
        Text(
          "\(rounds.filter{!$0.votes.isEmpty}.count) 轮投票 · \(scene.people.filter{!$0.alive}.count) 人出局"
        ).font(.caption).foregroundStyle(
          Color.dim)
        Spacer()
        Button("返回圆桌", action: close)
        Button {
          close()
          s.seek(0, play: true)
        } label: {
          Label("再看一遍", systemImage: "play.fill").fixedSize()
        }
        .buttonStyle(.borderedProminent).tint(Color.sand).foregroundStyle(.black)
      }.font(.footnote.bold()).lineLimit(1).minimumScaleFactor(0.74).padding(10)
    }.background(Color(rgb: 0x11141f)).clipShape(RoundedRectangle(cornerRadius: 18))
      .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.sand.opacity(0.4)))
      .padding(7).background(.black.opacity(0.83))
  }
  private func group(_ wolves: Bool) -> some View {
    let people = scene.people.filter { ($0.role == "狼人") == wolves }
    return VStack(spacing: 0) {
      HStack {
        Text(wolves ? "狼人阵营" : "好人阵营").foregroundStyle(wolves ? Color(rgb: 0xff9988) : .mint)
          .font(.subheadline.bold())
        Spacer()
        Text("存活 \(people.filter(\.alive).count) / \(people.count)").font(.caption).foregroundStyle(
          Color.dim)
      }.padding(.vertical, 9)
      Divider()
      ForEach(people) { p in
        HStack(spacing: 6) {
          DuelPortrait(model: p.actor, index: 0, mood: .idle, active: false).frame(
            width: 34, height: 45
          )
          .offset(y: 7).frame(width: 35, height: 35).background(.white.opacity(0.08)).clipShape(
            Circle())
          Text(p.name).font(.subheadline.bold())
          Spacer()
          Text(p.role).font(.caption.bold()).foregroundStyle(p.color)
          Text(
            p.alive
              ? "存活" : "第 \(p.deathDay) \(["狼刀","毒杀"].contains(p.cause) ? "夜":"天") · \(p.cause)"
          )
          .font(.caption2).foregroundStyle(p.alive ? Color.mint : .dim)
        }.lineLimit(1).minimumScaleFactor(0.72).padding(.horizontal, 5).frame(height: 44)
          .background(
            p.alive ? .white.opacity(0.035) : .clear, in: RoundedRectangle(cornerRadius: 8))
      }
    }
  }
  private func jump(_ index: Int) {
    close()
    s.seek(index)
  }
  private func node(_ key: String) -> Int? {
    s.nodes.firstIndex { node in
      guard let i = node.line, s.journal.indices.contains(i), i < s.director.cutoff else {
        return false
      }
      let row = s.journal[i]
      return CouncilNode.visible(row, s.reveal)
        && "\(node.turn)/\(row["type"].text)/\(row["seat"].text)" == key
    }
  }
  private var timeline: some View {
    VStack(spacing: 10) {
      ForEach(picks) { p in
        if let index = node(p.key) {
          Button {
            jump(index)
          } label: {
            HStack {
              Text(p.label).foregroundStyle(Color.sand)
              Text(p.text).multilineTextAlignment(.leading)
              Spacer()
              Image(systemName: "play.fill").foregroundStyle(Color.sand)
            }.font(.caption).padding(.vertical, 5).contentShape(Rectangle())
          }.accessibilityIdentifier("council-pick-\(index)")
          Divider()
        }
      }
      ForEach(rounds) { round in
        HStack(alignment: .top, spacing: 10) {
          Image(systemName: round.night ? "moon.stars" : "sun.max")
            .foregroundStyle(round.night ? Color(rgb: 0xb2caff) : .sand)
            .frame(width: 30, height: 30).background(.white.opacity(0.08), in: Circle())
          VStack(alignment: .leading, spacing: 7) {
            HStack {
              Text(round.when).foregroundStyle(Color.dim)
              Spacer()
              Button {
                jump(round.index)
              } label: {
                Label("回看", systemImage: "play.fill").font(.caption2)
              }
              .buttonStyle(.bordered).tint(.sand).accessibilityIdentifier(
                "council-jump-\(round.index)")
            }.font(.caption)
            Text(round.headline).font(.subheadline.bold())
            ForEach(round.details, id: \.self) { text in
              Text(text).font(.caption).foregroundStyle(Color.dim)
            }
            if !round.votes.isEmpty {
              DisclosureGroup("查看票型") {
                ForEach(round.votes, id: \.self) { line in
                  Text(line).foregroundStyle(Color.dim).frame(
                    maxWidth: .infinity, alignment: .leading
                  ).padding(.top, 4)
                }
              }.font(.caption).tint(.sand)
            }
          }
        }
      }
    }.task {
      let names = Dictionary(uniqueKeysWithValues: scene.people.map { ($0.id, $0.name) })
      picks = CouncilFinding.read(s.state, scene.lines, names: names)
    }
  }
}

// A turn may finish with an announcement for the next night. Only its
// resolved votes, deaths and decisions belong in this row.
struct CouncilRound: Identifiable {
  let id, index: Int
  let when, headline: String
  let night: Bool
  let details, votes: [String]
  static func history(_ scene: CouncilScene, _ nodes: [CouncilNode]) -> [Self] {
    let entries = scene.lines.filter { r in
      [
        "death", "vote", "election_vote", "sheriff", "seer", "witch", "wolf_chat", "hunter",
        "badge", "fool",
      ].contains(r["type"].text) || r["type"].text == "system"
        && (r["text"].text.contains("平安夜") || r["dawn"].text == "no_others")
    }
    let turns = Dictionary(grouping: entries, by: { $0["turn"].int })
    var seen = Set<String>()
    return turns.keys.sorted().compactMap { turn in
      guard let rows = turns[turn], let first = rows.first,
        let start = nodes.firstIndex(where: { $0.turn == turn })
      else { return nil }
      let day = max(first["day"].int, 1)
      let night =
        ["night", "dawn"].contains(first["phase"].text)
        || ["seer", "witch", "wolf_chat"].contains(first["type"].text)
      let election = rows.contains { ["election_vote", "sheriff"].contains($0["type"].text) }
      let revote = !night && !seen.insert("\(day)-\(election)").inserted
      let when =
        election ? (revote ? "警长复投" : "警长竞选") : "第 \(day) " + (night ? "夜" : revote ? "天复投" : "天")
      let deaths = rows.filter { $0["type"].text == "death" }.flatMap {
        $0["target"].text.split(separator: ",").map(String.init)
      }
      let ballots = rows.filter { ["vote", "election_vote"].contains($0["type"].text) }
      let groups = Dictionary(grouping: ballots, by: { $0["target"].text })
      func total(_ seat: String) -> Double {
        groups[seat, default: []].reduce(0) { $0 + max(1, $1["weight"].double) }
      }
      let votes = groups.keys.sorted { a, b in total(a) == total(b) ? a < b : total(a) > total(b) }
        .map { seat in
          let voters = groups[seat, default: []].map {
            scene.name($0["seat"].text) + ($0["weight"].double > 1 ? " ×1.5" : "")
          }
          return (seat.isEmpty ? "弃票" : scene.name(seat)) + "   " + voters.joined(separator: "、")
            + "   " + String(format: "%g 票", total(seat))
        }
      let headline: String
      if election {
        if let badge = rows.first(where: { $0["type"].text == "sheriff" }) {
          headline =
            badge["target"].text.isEmpty ? "本局无警长" : scene.name(badge["target"].text) + " 当选警长"
        } else {
          headline = "平票，进入加赛"
        }
      } else if rows.contains(where: { $0["dawn"].text == "no_others" }) {
        headline = "昨夜没有其他玩家出局"
      } else if night {
        headline =
          deaths.isEmpty
          ? (day == 1 && scene.people.count == 12 && first["phase"].text == "night"
            ? "首夜行动" : "平安夜")
          : deaths.map { scene.name($0) + (scene.person($0)?.cause == "毒杀" ? " 被毒杀" : " 被袭击") }
            .joined(separator: "、")
      } else if let fool = rows.first(where: { $0["type"].text == "fool" }) {
        headline = scene.name(fool["seat"].text) + " 翻牌 · 愚者免放逐"
      } else if let out = deaths.first, scene.person(out)?.cause == "自爆" {
        headline = scene.name(out) + " 自爆"
      } else if let out = deaths.first {
        headline = scene.name(out) + " 被放逐 · " + String(format: "%g 票", total(out))
      } else if let notice = scene.lines.first(where: {
        $0["turn"].int == turn && $0["text"].text.contains("平票")
      }) {
        headline = notice["text"].text.contains("加赛") ? "平票，进入加赛" : "平票，无人出局"
      } else {
        headline = groups.keys.allSatisfy { $0.isEmpty } ? "全员弃票" : "平票，无人出局"
      }
      let details = rows.compactMap { r -> String? in
        let kind = r["type"].text
        if kind == "seer" || kind == "badge" || kind == "hunter"
          || (kind == "witch" && !r["target"].text.isEmpty)
        {
          return String(r["text"].text.prefix(while: { $0 != "（" }))
        }
        return nil
      }
      let key = nodes.firstIndex { $0.turn == turn && $0.label == "查验" } ?? start
      return Self(
        id: turn, index: key, when: when, headline: headline, night: night, details: details,
        votes: votes)
    }
  }
}
