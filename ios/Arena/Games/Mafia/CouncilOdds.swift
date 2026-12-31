import Foundation
import SwiftUI

/// Native equivalent of public/games/mafia/odds.js. The fixed samples depend
/// only on the visible position, never on later frames or the actual winner.
actor CouncilOdds {
  static let shared = CouncilOdds()
  struct Result: Sendable, Equatable {
    let good, wolf, draw: Int
  }
  struct Position: Sendable {
    let roles: [String]
    let day, limit, badge, revealed, attack, shot: Int
    let night, election, heal, poison, doubleSave, inspected, poisoned: Bool
    let rule: String
    let candidates, runoff: [Int]
    let checked: Set<Int>
    let potion: Int?
    var suspects = [Int: Int]()
    var votes = [Int: Int]()

    init?(_ state: Field, _ rows: [Field]) {
      let all = state["seats"].strings
      guard (4...20).contains(all.count), Set(all).count == all.count,
        state["result"].text.isEmpty, (1...100).contains(state["day"].int)
      else { return nil }
      let people = state["players"]
      let seats = all.filter { people[$0]["alive"].flag }.sorted {
        people[$0]["role"].text < people[$1]["role"].text
      }
      func index(_ id: String) -> Int { seats.firstIndex(of: id) ?? -1 }
      let round = state["day"].int
      let today = rows.filter { $0["day"].int == round }
      let drug = today.last { $0["type"].text == "witch" }
      roles = seats.map { people[$0]["role"].text }
      day = round
      let cap = state["max_days"].int
      limit = cap > 0 ? min(100, cap) : round + all.count * 2
      rule = state["win_rule"].text.isEmpty ? "parity" : state["win_rule"].text
      badge = index(state["sheriff"].text)
      revealed = seats.firstIndex { people[$0]["revealed"].flag } ?? -1
      candidates = state["election"].strings.map(index)
      election = state["election"].exists
      night = election || ["night", "signup", "dawn"].contains(state["phase"].text)
      runoff = state["pk"].strings.map(index)
      heal = state["witch_potions"]["heal"].flag
      poison = state["witch_potions"]["poison"].flag
      doubleSave = state["double_save"].flag
      checked = Set(
        rows.filter { $0["type"].text == "seer" }.map { index($0["target"].text) }.filter {
          $0 >= 0
        })
      inspected = today.contains { $0["type"].text == "seer" }
      potion = drug.map { index($0["target"].text) }
      poisoned = drug.map(CouncilNode.usedPoison) ?? false
      attack = index(
        today.last { $0["type"].text == "wolf_chat" && CouncilNode.finalKnife($0) }?["target"]
          .text ?? "")
      shot = index(
        today.last { $0["type"].text == "hunter" && $0["turn"].int > state["turn"].int }?["target"]
          .text ?? "")
      for row in today {
        let from = index(row["seat"].text)
        let to = index(row["target"].text)
        if row["type"].text == "speech", row["campaign"].flag == election,
          row["defense"].flag == !runoff.isEmpty, !row["target"].text.isEmpty
        {
          suspects[from] = to
        }
        if row["type"].text == (election ? "election_vote" : "vote"),
          row["turn"].int > state["turn"].int
        {
          votes[from] = to
        }
      }
    }

    enum Winner { case wolf, good, draw }
    func play(_ sample: UInt32) -> Winner {
      var seed = sample &* 0x9e37_79b1
      func random() -> Double {
        seed = 1_664_525 &* seed &+ 1_013_904_223
        return Double(seed) / 4_294_967_296
      }
      let seer = roles.firstIndex(of: "seer") ?? -1
      let witch = roles.firstIndex(of: "witch") ?? -1
      func wolf(_ i: Int) -> Bool { roles.indices.contains(i) && roles[i] == "wolf" }
      var alive = Array(roles.indices)
      var badge = self.badge
      var revealed = self.revealed
      var checked = self.checked
      var heal = self.heal
      var poison = self.poison
      func winner() -> Winner? {
        var wolves = 0
        var people = 0
        for i in alive {
          if wolf(i) { wolves += 1 } else if roles[i] == "villager" { people += 1 }
        }
        if wolves == 0 { return .good }
        let gods = alive.count - wolves - people
        if people + gods == 0 || (rule == "edge" && (people == 0 || gods == 0))
          || (rule == "parity" && wolves >= people + gods)
        {
          return .wolf
        }
        return nil
      }
      func pick(_ pool: [Int], _ weight: ((Int) -> Double)? = nil) -> Int {
        guard let last = pool.last else { return -1 }
        guard let weight else { return pool[Int(random() * Double(pool.count))] }
        let weights = pool.map(weight)
        var roll = random() * weights.reduce(0, +)
        for j in pool.indices {
          roll -= weights[j]
          if roll < 0 { return pool[j] }
        }
        return last
      }
      func suspicion(_ i: Int) -> Double {
        if checked.contains(i) && alive.contains(seer) { return wolf(i) ? 7 : 0.25 }
        return wolf(i) ? 1.8 : 1
      }
      func deaths(_ victim: Int, _ poisoned: Int, _ shot: Int) {
        alive.removeAll { $0 == victim || $0 == poisoned }
        if roles.indices.contains(victim), roles[victim] == "hunter", victim != poisoned {
          let target = shot >= 0 ? shot : pick(alive, suspicion)
          alive.removeAll { $0 == target }
        }
        if !alive.contains(badge) { badge = -1 }
      }
      func ballot(_ first: Bool, _ campaign: Bool, _ pk: [Int]) -> Int {
        let eligible = alive.filter { $0 != revealed }
        let pool = pk.isEmpty ? (campaign ? candidates : eligible) : pk
        let excluded = campaign ? candidates : pk
        let voters = eligible.filter { !excluded.contains($0) }
        func weight(_ i: Int) -> Double { campaign ? 1 : suspicion(i) }
        let focus = pick(pool, weight)
        let pack = pick(pool.filter { wolf($0) == campaign })
        var tally = [Int: Double]()
        for i in voters {
          let to: Int
          if first, let vote = votes[i] {
            to = vote
          } else if first, !campaign, let named = suspects[i], pool.contains(named), random() < 0.62
          {
            to = named
          } else if wolf(i), pack >= 0, random() < 0.78 {
            to = pack
          } else if focus != i, random() < 0.48 {
            to = focus
          } else {
            to = pick(pool.filter { $0 != i }, weight)
          }
          if to >= 0 { tally[to, default: 0] += i == badge ? 1.5 : 1 }
        }
        guard let top = tally.values.max() else { return -1 }
        let leaders = pool.filter { tally[$0] == top }
        if leaders.count == 1 { return leaders[0] }
        if pk.isEmpty, !leaders.isEmpty, campaign || leaders.count < voters.count {
          return ballot(false, campaign, leaders)
        }
        return -1
      }
      guard day <= limit else { return .draw }
      for d in day...limit {
        let first = d == day
        if !first || night {
          let victim = first && attack >= 0 ? attack : pick(alive.filter { !wolf($0) })
          if alive.contains(seer), !(first && inspected) {
            let target = pick(alive.filter { $0 != seer && !checked.contains($0) })
            if target >= 0 { checked.insert(target) }
          }
          var saved = false
          var dose = -1
          if first, let potion {
            if poisoned {
              dose = potion
              poison = false
            } else if potion >= 0 {
              saved = true
              heal = false
              if victim == witch { poison = false }
            }
          } else if alive.contains(witch) {
            if heal && (victim != witch || (doubleSave && d == 1 && poison)) {
              saved = true
              heal = false
              if victim == witch { poison = false }
            } else if poison && (victim == witch || random() < 0.55) {
              dose = pick(alive.filter { $0 != witch }, suspicion)
              poison = false
            }
          }
          if first && election { badge = ballot(true, true, runoff) }
          deaths(saved ? -1 : victim, dose, first ? shot : -1)
          if let result = winner() { return result }
        }
        let current = first && !night
        let exiled = ballot(current, false, current ? runoff : [])
        if roles.indices.contains(exiled), roles[exiled] == "fool" {
          revealed = exiled
          if badge == exiled { badge = -1 }
        } else {
          deaths(exiled, -1, current ? shot : -1)
        }
        if let result = winner() { return result }
      }
      return .draw
    }
  }
  func estimate(_ position: Position) -> Result? {
    var good = 0
    var draw = 0
    for sample: UInt32 in 1...1024 {
      if Task.isCancelled { return nil }
      switch position.play(sample) {
      case .good: good += 1
      case .draw: draw += 1
      case .wolf: break
      }
    }
    let percent = (good * 100 + 512) / 1024
    let combined = ((good + draw) * 100 + 512) / 1024
    return Result(good: percent, wolf: 100 - combined, draw: combined - percent)
  }
}

struct CouncilOddsBar: View {
  let s: Spectator
  @State private var result: CouncilOdds.Result?
  var body: some View {
    let key = "\(s.director.shotID)-\(s.director.cutoff)-\(s.director.landed)"
    let blue = Color(rgb: 0x8fe3ff)
    let red = Color(rgb: 0xff9a86)
    VStack(spacing: 3) {
      if let result {
        HStack(spacing: 4) {
          Text(tr("好人 \(result.good)%", "Village \(result.good)%")).foregroundStyle(blue)
          Text(result.draw > 0 ? tr("平 \(result.draw)%", "Draw \(result.draw)%") : tr("胜率", "vs")).foregroundStyle(Color.dim)
          Text(tr("\(result.wolf)% 狼人", "\(result.wolf)% Wolves")).foregroundStyle(red)
        }.font(.system(size: 11, weight: .bold)).minimumScaleFactor(0.7).lineLimit(1)
        GeometryReader { g in
          HStack(spacing: 0) {
            blue.frame(width: g.size.width * CGFloat(result.good) / 100)
            Color.gray
            red.frame(width: g.size.width * CGFloat(result.wolf) / 100)
          }
        }.frame(height: 3)
      }
    }.frame(width: 142, height: 23).padding(.trailing, 10).padding(.top, 6)
      .accessibilityElement(children: .combine).accessibilityIdentifier("council-odds")
      .task(id: key) {
        result = nil
        guard s.reveal,
          let data = CouncilOdds.Position(s.director.landed ? s.state : s.director.before, s.lines)
        else { return }
        let estimate = await CouncilOdds.shared.estimate(data)
        if !Task.isCancelled && s.reveal { result = estimate }
      }
  }
}
