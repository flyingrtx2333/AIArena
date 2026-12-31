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
          Text(tr("终局复盘", "Recap") + "   #\(s.match?.id ?? 0)   ·   \(scene.people.count)" + tr(" 人局", " players")).font(.caption)
          Label(scene.result, systemImage: "crown").foregroundStyle(Color.sand)
            .font(.system(size: 25, weight: .bold, design: .serif))
          Text(CouncilText.round(scene.beat.day, night: s.state["finish_phase"].text == "night")
            + " · " + gameText(scene.beat.text)).font(.subheadline)
        }
        Spacer()
        StageButton("xmark", tr("关闭", "Close"), close).accessibilityIdentifier("council-report-close")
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
            Label(page ? tr("关键回合", "Highlights") : tr("身份揭晓", "Roles"), systemImage: page ? "clock.arrow.circlepath" : "person.2")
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
        let voteCount = rounds.filter { !$0.votes.isEmpty }.count
        let eliminated = scene.people.filter { !$0.alive }.count
        Text(tr("\(voteCount) 轮投票 · \(eliminated) 人出局", "Votes \(voteCount) · Out \(eliminated)"))
          .font(.caption).foregroundStyle(Color.dim)
        Spacer()
        Button(tr("返回圆桌", "Back to table"), action: close)
        Button {
          close()
          s.seek(0, play: true)
        } label: {
          Label(tr("再看一遍", "Replay"), systemImage: "play.fill").fixedSize()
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
        Text(gameText(wolves ? "狼人阵营" : "好人阵营")).foregroundStyle(wolves ? Color(rgb: 0xff9988) : .mint)
          .font(.subheadline.bold())
        Spacer()
        Text(gameText("存活") + " \(people.filter(\.alive).count) / \(people.count)").font(.caption).foregroundStyle(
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
          Text(gameText(p.role)).font(.caption.bold()).foregroundStyle(p.color)
          Text(
            p.alive
              ? gameText("存活") : CouncilText.round(p.deathDay, night: ["狼刀", "毒杀", "夜间出局"].contains(p.cause))
                + " · " + (p.cause == "放逐" ? gameText("被放逐") : gameText(p.cause))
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
              Text(gameText(p.label)).foregroundStyle(Color.sand)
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
                Label(tr("回看", "Watch"), systemImage: "play.fill").font(.caption2)
              }
              .buttonStyle(.bordered).tint(.sand).accessibilityIdentifier(
                "council-jump-\(round.index)")
            }.font(.caption)
            Text(round.headline).font(.subheadline.bold())
            ForEach(round.details, id: \.self) { text in
              Text(text).font(.caption).foregroundStyle(Color.dim)
            }
            if !round.votes.isEmpty {
              DisclosureGroup(tr("查看票型", "View votes")) {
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
        election ? gameText(revote ? "警长复投" : "警长竞选")
        : CouncilText.round(day, night: night) + (revote ? tr("复投", " runoff") : "")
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
          return (seat.isEmpty ? gameText("弃票") : scene.name(seat)) + "   " + voters.joined(separator: CouncilText.separator)
            + "   " + CouncilText.votes(total(seat))
        }
      let headline: String
      if election {
        if let badge = rows.first(where: { $0["type"].text == "sheriff" }) {
          headline =
            badge["target"].text.isEmpty ? gameText("本局无警长") : scene.name(badge["target"].text) + tr(" 当选警长", " elected sheriff")
        } else {
          headline = gameText("平票，进入加赛")
        }
      } else if rows.contains(where: { $0["dawn"].text == "no_others" }) {
        headline = gameText("昨夜没有其他玩家出局")
      } else if night {
        headline =
          deaths.isEmpty
          ? gameText(day == 1 && scene.people.count == 12 && first["phase"].text == "night"
            ? "首夜行动" : "平安夜")
          : deaths.map { scene.name($0) + (scene.person($0)?.cause == "毒杀" ? tr(" 被毒杀", " poisoned") : tr(" 被袭击", " attacked")) }
            .joined(separator: CouncilText.separator)
      } else if let fool = rows.first(where: { $0["type"].text == "fool" }) {
        headline = scene.name(fool["seat"].text) + tr(" 翻牌 · 愚者免放逐", " revealed the Fool and was spared")
      } else if let out = deaths.first, scene.person(out)?.cause == "自爆" {
        headline = scene.name(out) + tr(" 自爆", " self-destructed")
      } else if let out = deaths.first {
        headline = scene.name(out) + tr(" 被放逐 · ", " banished · ") + CouncilText.votes(total(out))
      } else if let notice = scene.lines.first(where: {
        $0["turn"].int == turn && $0["text"].text.contains("平票")
      }) {
        headline = gameText(notice["text"].text.contains("加赛") ? "平票，进入加赛" : "平票，无人出局")
      } else {
        headline = gameText(groups.keys.allSatisfy { $0.isEmpty } ? "全员弃票" : "平票，无人出局")
      }
      let details = rows.compactMap { r -> String? in
        let kind = r["type"].text
        if kind == "seer" || kind == "badge" || kind == "hunter"
          || (kind == "witch" && !r["target"].text.isEmpty)
        {
          return scene.entry(r, includeNote: false)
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
