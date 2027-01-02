import Foundation
import UIKit

enum MotoWorld: String, CaseIterable, Identifiable, Codable {
  case coast, city, forest, pass, snow, dunes
  var id: String { rawValue }

  var title: String {
    switch self {
    case .coast: tr("滨海长桥", "Coastal Crossing")
    case .city: tr("霓虹都市", "Neon City")
    case .forest: tr("雾松公路", "Pine Highway")
    case .pass: tr("雷雨山路", "Storm Pass")
    case .snow: tr("雪山隘口", "Alpine Pass")
    case .dunes: tr("风沙大漠", "Desert Run")
    }
  }

  var skyColor: UIColor {
    switch self {
    case .coast: UIColor(red: 0.38, green: 0.68, blue: 0.94, alpha: 1)
    case .city: UIColor(red: 0.05, green: 0.06, blue: 0.14, alpha: 1)
    case .forest: UIColor(red: 0.48, green: 0.60, blue: 0.66, alpha: 1)
    case .pass: UIColor(red: 0.18, green: 0.22, blue: 0.30, alpha: 1)
    case .snow: UIColor(red: 0.68, green: 0.80, blue: 0.92, alpha: 1)
    case .dunes: UIColor(red: 0.88, green: 0.66, blue: 0.42, alpha: 1)
    }
  }

  var fogColor: UIColor {
    switch self {
    case .coast: UIColor(red: 0.62, green: 0.80, blue: 0.95, alpha: 1)
    case .city: UIColor(red: 0.08, green: 0.07, blue: 0.18, alpha: 1)
    case .forest: UIColor(red: 0.56, green: 0.66, blue: 0.68, alpha: 1)
    case .pass: UIColor(red: 0.22, green: 0.26, blue: 0.34, alpha: 1)
    case .snow: UIColor(red: 0.78, green: 0.86, blue: 0.94, alpha: 1)
    case .dunes: UIColor(red: 0.86, green: 0.70, blue: 0.50, alpha: 1)
    }
  }

  var groundColor: UIColor {
    switch self {
    case .coast: UIColor(red: 0.10, green: 0.44, blue: 0.68, alpha: 1)
    case .city: UIColor(red: 0.07, green: 0.08, blue: 0.12, alpha: 1)
    case .forest: UIColor(red: 0.14, green: 0.28, blue: 0.16, alpha: 1)
    case .pass: UIColor(red: 0.18, green: 0.20, blue: 0.18, alpha: 1)
    case .snow: UIColor(red: 0.86, green: 0.90, blue: 0.95, alpha: 1)
    case .dunes: UIColor(red: 0.76, green: 0.56, blue: 0.34, alpha: 1)
    }
  }

  var railColor: UIColor {
    switch self {
    case .city: UIColor(red: 0.25, green: 0.82, blue: 1.0, alpha: 1)
    case .coast: UIColor(red: 0.86, green: 0.90, blue: 0.94, alpha: 1)
    case .dunes: UIColor(red: 0.74, green: 0.64, blue: 0.54, alpha: 1)
    default: UIColor(red: 0.74, green: 0.78, blue: 0.82, alpha: 1)
    }
  }

  var isNight: Bool { self == .city || self == .pass }
}

struct MotoOpponent: Identifiable, Hashable {
  let model: String
  let source: Int
  let average: Double
  let wins: Int
  let runs: Int
  var id: String { "\(model)#\(source)" }
  var displayName: String { Hub.label(model) }
}

struct MotoBend {
  let start: Double
  let end: Double
  let angle: Double
  let safe: Double
}

struct MotoHill {
  let start: Double
  let end: Double
  let height: Double
}

struct MotoTrafficCar {
  let s: Double
  let x: Double
  let v: Double
  let half: Double
  let kind: String
  let change: Double?
  let brake: Double?
  let swerve: Double
  let handling: Bool
  let waits: [[Double]]
  let impulses: [[Double]]
  let kicks: [[Double]]
  let tip: Double?
  let origin: Double
  let passing: Double?
  let spill: Double?
  let veer: Double
}

struct MotoAISample {
  let s: Double
  let x: Double
  let v: Double
  let flags: Int
  let kick: Int
  let vx: Double
}

struct MotoCourse {
  let world: MotoWorld
  let length: Double
  let timeLimit: Double
  let weather: String
  let phase: Double
  let bends: [MotoBend]
  let hills: [MotoHill]
  let traffic: [MotoTrafficCar]
}

struct MotoDuelFrame {
  let course: MotoCourse
  let seats: [String]
  let dt: Double
  let ais: [[MotoAISample]]
  let gridX: [Double]
}

struct MotoReplaySample {
  let s: Double
  let x: Double
  let v: Double
  let hp: Double
  let nitro: Double
  let flags: Int
  let kick: Int
  let vx: Double
}

struct MotoReplayStage {
  let matchID: Int
  let stage: Int
  let totalStages: Int
  let course: MotoCourse
  let seats: [String]
  let names: [String]
  let dt: Double
  let samples: [[MotoReplaySample]]  // [tick][seatIndex]
  let geometry: MotoTrackGeometry

  var duration: Double {
    max(dt, Double(max(0, samples.count - 1)) * dt)
  }

  func bikeState(seatIndex: Int, at time: Double) -> MotoBikeState {
    let seat = seatIndex < seats.count ? seats[seatIndex] : "A"
    guard !samples.isEmpty else {
      return MotoBikeState(seat: seat, aiIndex: seatIndex, s: 0, x: 0)
    }
    let u = MotoTrafficMath.clamp(time / dt, 0, Double(samples.count - 1))
    let i = Int(floor(u))
    let j = min(samples.count - 1, i + 1)
    let f = u - Double(i)
    guard seatIndex < samples[i].count, seatIndex < samples[j].count else {
      return MotoBikeState(seat: seat, aiIndex: seatIndex, s: 0, x: 0)
    }
    let a = samples[i][seatIndex]
    let b = samples[j][seatIndex]
    var bike = MotoBikeState(
      seat: seat,
      aiIndex: seatIndex,
      s: a.s + (b.s - a.s) * f,
      x: a.x + (b.x - a.x) * f
    )
    bike.v = a.v + (b.v - a.v) * f
    bike.vx = a.vx + (b.vx - a.vx) * f
    bike.hp = a.hp + (b.hp - a.hp) * f
    bike.nitro = a.nitro + (b.nitro - a.nitro) * f
    bike.lean = MotoTrafficMath.clamp(bike.vx * 0.16, -0.95, 0.95)
    bike.down = (a.flags & 16) != 0 ? 1.0 : 0.0
    bike.guardUntil = (a.flags & 4) != 0 ? time + 0.1 : 0
    bike.kickSide = a.kick
    bike.kickUntil = a.kick != 0 ? time + 0.1 : 0
    return bike
  }

  func flags(seatIndex: Int, at time: Double) -> Int {
    guard !samples.isEmpty else { return 0 }
    let idx = min(samples.count - 1, max(0, Int(floor(time / dt))))
    guard seatIndex < samples[idx].count else { return 0 }
    return samples[idx][seatIndex].flags
  }
}

enum MotoAPI {
  @MainActor
  static func listOpponents(account: PlayerAccount) async throws -> [MotoOpponent] {
    let response = try await account.post("games/moto/duel", ["action": "duel_list"])
    return response["opponents"].rows.compactMap { row in
      let model = row["model"].text
      let source = row["source"].int
      guard !model.isEmpty, source > 0 else { return nil }
      return MotoOpponent(
        model: model,
        source: source,
        average: row["average"].double,
        wins: row["wins"].int,
        runs: row["runs"].int
      )
    }
  }

  @MainActor
  static func startLocalRace(
    opponents: [MotoOpponent],
    world: MotoWorld,
    seed: Int,
    account: PlayerAccount
  ) async throws -> MotoDuelFrame {
    let oppPayload: [[String: Any]] = opponents.map { ["model": $0.model, "source": $0.source] }
    let response = try await account.post(
      "games/moto/duel",
      [
        "action": "duel_local",
        "opponents": oppPayload,
        "world": world.rawValue,
        "seed": seed,
      ]
    )
    let frame = response["frame"]
    guard frame.exists else {
      throw MemberError(tr("未能获取赛道数据，请重试", "Could not load race data"))
    }
    return try parseFrame(frame, fallbackWorld: world)
  }

  @MainActor
  static func saveReplay(
    seed: Int,
    world: MotoWorld,
    opponents: [MotoOpponent],
    samples: [[[Double]]],
    times: [String: Double],
    account: PlayerAccount
  ) async throws -> Int? {
    let response = try await account.post(
      "games/moto/duel",
      [
        "action": "duel_save",
        "seed": seed,
        "world": world.rawValue,
        "opponents": opponents.map(\.model),
        "samples": samples,
        "times": times,
      ]
    )
    let id = response["id"].int
    return id > 0 ? id : nil
  }

  static func inviteURL(world: MotoWorld, seed: Int) -> URL {
    var comps = URLComponents(url: Hub.origin, resolvingAgainstBaseURL: false)!
    comps.path = Game.moto.path
    comps.queryItems = [
      URLQueryItem(name: "duel", value: "1"),
      URLQueryItem(name: "world", value: world.rawValue),
      URLQueryItem(name: "seed", value: String(seed)),
    ]
    return comps.url!
  }

  static func loadReplayStage(
    matchID: Int,
    stage: Int,
    players: [String]
  ) async throws -> MotoReplayStage {
    let raw = try await MatchService.shared.read(
      .moto, "frame?id=\(matchID)&turn=\(stage)", cacheKey: "moto-\(matchID)-\(stage)")
    let state = raw["state"].exists ? raw["state"] : raw
    guard state["course"].exists, !state["samples"].rows.isEmpty else {
      throw MemberError(tr("未能加载该场回放数据", "Unable to load replay data"))
    }
    let course = parseCourse(state["course"], fallbackWorld: .coast)
    let seats = state["seats"].strings
    let dt = state["dt"].double > 0 ? state["dt"].double : 0.2
    let totalStages = max(stage, state["max_turns"].int)
    let samples: [[MotoReplaySample]] = state["samples"].rows.map { tickRow in
      tickRow.rows.map { bikeRow in
        let v = bikeRow.rows
        return MotoReplaySample(
          s: v.count > 0 ? v[0].double : 0,
          x: v.count > 1 ? v[1].double : 0,
          v: v.count > 2 ? v[2].double : 0,
          hp: v.count > 3 ? v[3].double : 100,
          nitro: v.count > 4 ? v[4].double : 0,
          flags: v.count > 5 ? v[5].int : 0,
          kick: v.count > 6 ? v[6].int : 0,
          vx: v.count > 7 ? v[7].double : 0
        )
      }
    }
    let names = seats.enumerated().map { idx, seat in
      idx < players.count && !players[idx].isEmpty ? Hub.label(players[idx]) : seat
    }
    return MotoReplayStage(
      matchID: matchID,
      stage: stage,
      totalStages: totalStages,
      course: course,
      seats: seats,
      names: names,
      dt: dt,
      samples: samples,
      geometry: MotoTrackGeometry(course: course)
    )
  }

  static func parseCourse(_ c: Field, fallbackWorld: MotoWorld) -> MotoCourse {
    let world = MotoWorld(rawValue: c["world"].text) ?? fallbackWorld
    let length = max(400, c["length"].double)
    let timeLimit = c["timeLimit"].double > 0 ? c["timeLimit"].double : 120
    let weather = c["weather"].text
    let phase = c["phase"].double

    let bends = c["bends"].rows.map { row in
      MotoBend(
        start: row["start"].double,
        end: row["end"].double,
        angle: row["angle"].double,
        safe: row["safe"].double > 0 ? row["safe"].double : 45
      )
    }

    let hills = c["hills"].rows.map { row in
      MotoHill(
        start: row["start"].double,
        end: row["end"].double,
        height: row["height"].double
      )
    }

    let traffic = c["traffic"].rows.map { row in
      MotoTrafficCar(
        s: row["s"].double,
        x: row["x"].double,
        v: row["v"].double,
        half: row["half"].double > 0 ? row["half"].double : 2.35,
        kind: row["kind"].text.isEmpty ? "sedan" : row["kind"].text,
        change: row["change"].exists ? row["change"].double : nil,
        brake: row["brake"].exists ? row["brake"].double : nil,
        swerve: row["swerve"].double,
        handling: row["handling"].flag,
        waits: row["waits"].rows.map { $0.rows.map(\.double) },
        impulses: row["impulses"].rows.map { $0.rows.map(\.double) },
        kicks: row["kicks"].rows.map { $0.rows.map(\.double) },
        tip: row["tip"].exists ? row["tip"].double : nil,
        origin: row["origin"].exists ? row["origin"].double : row["x"].double,
        passing: row["passing"].exists ? row["passing"].double : nil,
        spill: row["spill"].exists ? row["spill"].double : nil,
        veer: row["veer"].double
      )
    }
    return MotoCourse(
      world: world,
      length: length,
      timeLimit: timeLimit,
      weather: weather,
      phase: phase,
      bends: bends,
      hills: hills,
      traffic: traffic
    )
  }

  static func parseFrame(_ frame: Field, fallbackWorld: MotoWorld) throws -> MotoDuelFrame {
    let course = parseCourse(frame["course"], fallbackWorld: fallbackWorld)

    let seats = frame["seats"].strings
    let dt = frame["dt"].double > 0 ? frame["dt"].double : 0.2

    var ais: [[MotoAISample]] = []
    let rawAis = frame["ais"].rows
    if !rawAis.isEmpty {
      for track in rawAis {
        ais.append(parseAISamples(track.rows))
      }
    } else if frame["ai"].exists {
      ais.append(parseAISamples(frame["ai"].rows))
    }

    var gridX: [Double] = []
    if let firstFrame = frame["samples"].rows.first {
      for bikeRow in firstFrame.rows {
        let vals = bikeRow.rows
        gridX.append(vals.count > 1 ? vals[1].double : 0)
      }
    }
    if gridX.count < seats.count {
      for i in gridX.count..<seats.count {
        gridX.append(Double(i % 2 == 0 ? -2 : 2) * 0.9)
      }
    }

    guard !seats.isEmpty, !ais.isEmpty else {
      throw MemberError(tr("赛道对手数据异常", "Invalid opponent telemetry"))
    }

    return MotoDuelFrame(
      course: course,
      seats: seats,
      dt: dt,
      ais: ais,
      gridX: gridX
    )
  }

  private static func parseAISamples(_ rows: [Field]) -> [MotoAISample] {
    rows.compactMap { row in
      let v = row.rows
      guard v.count >= 6 else { return nil }
      return MotoAISample(
        s: v[0].double,
        x: v[1].double,
        v: v[2].double,
        flags: v[3].int,
        kick: v[4].int,
        vx: v[5].double
      )
    }
  }
}
