import SwiftUI

@main struct ArenaApp: App {
  @State private var library = Library()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      Lobby(library: library)
        .preferredColorScheme(.dark)
        .tint(.ice)
        .task(id: phase) {
          guard phase == .active else { return }
          while !Task.isCancelled {
            if library.route == nil && library.stage == nil { await library.refresh() }
            try? await Task.sleep(for: .seconds(30))
          }
        }
        .task(id: phase) {
          if phase == .background { await library.sync() }
          guard phase == .active else { return }
          while !Task.isCancelled {
            do { try await library.account.refresh(library) } catch {
              if !Task.isCancelled { library.account.status = error.localizedDescription }
            }
            try? await Task.sleep(for: .seconds(30))
          }
        }
        .onOpenURL { url in Task { await library.handle(url) } }
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
          if let url = activity.webpageURL { Task { await library.handle(url) } }
        }
    }
  }
}
