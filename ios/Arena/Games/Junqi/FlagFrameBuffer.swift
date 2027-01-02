import Foundation

// One playback owns this short, in-memory window. Requests run in order so
// the immediately needed turn never waits behind a later one. A failed
// speculative read falls back to the normal foreground request.
@MainActor final class FlagFrameBuffer {
  private var entries = [Int: Task<Field?, Never>]()
  private var generation = 0

  func warm(after current: Int, through last: Int,
            read: @escaping @MainActor (Int) async throws -> Field) {
    guard current < last else { cancel(); return }
    let window = (current + 1)...(current + min(3, last - current))
    for turn in Array(entries.keys) where !window.contains(turn) {
      entries.removeValue(forKey: turn)?.cancel()
    }
    for turn in window where entries[turn] == nil {
      let previous = entries[turn - 1]
      entries[turn] = Task {
        _ = await previous?.value
        guard !Task.isCancelled else { return nil }
        return try? await read(turn)
      }
    }
  }

  func take(_ turn: Int) async throws -> Field? {
    guard let entry = entries[turn] else { return nil }
    let token = generation
    let frame = await entry.value
    guard !Task.isCancelled, token == generation, entries[turn] == entry else {
      throw CancellationError()
    }
    entries[turn] = nil
    return frame
  }

  func cancel() {
    generation += 1
    for entry in entries.values { entry.cancel() }
    entries.removeAll()
  }
}
