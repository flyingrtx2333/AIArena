import Foundation

// A live seat gets a masked board and up to 16 public events, newest first.
// Rebuild only the missing positions, never query a spectator or archive frame.
enum FlagRoomSteps {
  static func between(_ prior: Field, _ latest: Field, seat: String) -> [Field]? {
    let start = prior["turn"].int
    let end = latest["turn"].int
    guard start >= 0, end > start, end - start <= 16 else { return nil }
    let log = latest["log"].rows
    let events = Array(log.prefix(end - start).reversed())
    guard events.count == end - start else { return nil }
    let finalPlayers = latest["players"]
    let finalBoard = latest["board"].strings.map { FlagVision.piece($0, finalPlayers, seat) }
    var players = prior["players"]
    var board = prior["board"].strings.map { FlagVision.piece($0, players, seat) }
    guard board.count == 129, finalBoard.count == 129 else { return nil }
    let chat = latest["chat"].rows
    var marks = prior["marks"]
    var quiet = prior["quiet"].int
    var frames = [Field]()

    for (index, event) in events.enumerated() {
      let turn = start + index + 1
      let side = event["seat"].text
      let enemy = event["enemy"].text
      let outcome = event["outcome"].text
      guard event["turn"].int == turn, FlagMap.names[side] != nil else { return nil }

      func add(_ key: String, to army: String) {
        let p = players[army]
        players = players.adding([army: p.adding([key: Field(p[key].int + 1)])])
      }
      if outcome == "投降" {
        players = players.adding([side: players[side].adding(["surrendered": Field(true)])])
      } else {
        guard let route = FlagRoute(event["path"].numbers),
          board[route.start].hasPrefix(side),
          String(board[route.end].prefix(1)) == enemy else { return nil }
        let src = String(route.start), dst = String(route.end)
        let piece = board[route.start]
        board[route.start] = ""
        switch outcome {
        case "行军", "攻克", "夺旗":
          guard enemy.isEmpty == (outcome == "行军") else { return nil }
          board[route.end] = piece
          marks = marks.adding([dst: marks[src]])
          if outcome == "夺旗" { add("flags", to: side) }
        case "失利", "同归于尽":
          guard FlagMap.names[enemy] != nil else { return nil }
          if outcome == "同归于尽" {
            board[route.end] = ""
            marks = marks.adding([dst: Field()])
          }
        default: return nil
        }
        marks = marks.adding([src: Field()])
        if outcome == "攻克" || outcome == "夺旗" || outcome == "同归于尽" { add("score", to: side) }
        if outcome == "失利" || outcome == "同归于尽" { add("score", to: enemy) }
        quiet = enemy.isEmpty ? quiet + 1 : 0
      }

      for army in event["reveal"].strings {
        players = players.adding([army: players[army].adding(["revealed": Field(true)])])
        // Only show a flag the server identified, and only from its reveal onward.
        if let base = finalBoard.firstIndex(of: army + "旗"), board[base] == army + "?" {
          board[base] = army + "旗"
          marks = marks.adding([String(base): Field()])
        }
      }
      for army in event["out"].keys {
        guard FlagMap.names[army] != nil else { return nil }
        players = players.adding([army: players[army].adding(["alive": Field(false)])])
        for i in board.indices where board[i].hasPrefix(army) {
          board[i] = ""
          marks = marks.adding([String(i): Field()])
        }
      }
      if turn == end {
        guard board == finalBoard else { return nil }
        frames.append(latest)
        break
      }
      for army in FlagMap.names.keys {
        let count = board.filter { $0.hasPrefix(army) }.count
        players = players.adding([army: players[army].adding(["count": Field(count)])])
      }
      frames.append(prior.adding([
        "phase": Field("play"), "turn": Field(turn), "board": Field(board), "players": players,
        "quiet": Field(quiet), "active": events[index + 1]["seat"], "marks": marks,
        "markHints": Field(), "log": .array(log.filter { $0["turn"].int <= turn }),
        "chat": .array(chat.filter { $0["turn"].int <= turn }),
      ]))
    }
    return frames
  }
}
