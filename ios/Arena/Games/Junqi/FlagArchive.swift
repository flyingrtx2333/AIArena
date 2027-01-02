import Foundation

// A room recording has a member-scoped reader and may start after move zero.
// Never turn its negative ID into a public replay or a public cache key.
@MainActor struct FlagArchive: Identifiable {
  let account: any RoomPlaybackSource
  let member: String
  let replay: RoomReplay
  let faces: RoomFaces
  nonisolated let id: String

  init(account: any RoomPlaybackSource, member: String, replay: RoomReplay) {
    self.account = account
    self.member = member
    self.replay = replay
    faces = RoomFaces(replay.seats)
    id = replay.id
  }

  var authorized: Bool { !member.isEmpty && member == account.ref && replay.game == .junqi }

  func read(_ turn: Int) async throws -> Field {
    guard authorized, replay.framePath(turn) != nil else { throw ArenaError.invalid }
    let frame = try await account.roomFrame(replay, turn: turn, member: member)
    try Task.checkCancellation()
    guard authorized, replay.accepts(frame, at: turn) else { throw ArenaError.invalid }
    return frame
  }

  func usage(_ body: [String: Any]) async throws -> Field {
    guard authorized else { throw CancellationError() }
    let result = try await account.playbackUsage(body)
    guard authorized else { throw CancellationError() }
    return result
  }
}
