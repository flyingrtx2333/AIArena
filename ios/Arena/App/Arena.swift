import SwiftUI

@main struct ArenaApp: App {
  @UIApplicationDelegateAdaptor(ArenaOrientation.self) private var orientation
  @State private var library = Library()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      #if DEBUG && targetEnvironment(simulator)
        if CommandLine.arguments.contains("-offlineOwnerMatch") {
          OwnerMatchPreview()
        } else if CommandLine.arguments.contains("-offlineJoinRoom") {
          JoinRoomPreview()
        } else if CommandLine.arguments.contains("-offlineRoomSpeech") {
          RoomSpeechPreview()
        } else if CommandLine.arguments.contains("-offlineFlagPractice") {
          FlagPracticePreview()
        } else if CommandLine.arguments.contains("-offlineArmyRoom") {
          RoomPreview()
        } else if CommandLine.arguments.contains("-offlineCouncilRoom") {
          CouncilPreview()
        } else {
          lobby
        }
      #else
        lobby
      #endif
    }
  }
  private var lobby: some View {
    Lobby(library: library)
      // The localized icon name can be RTL, but both playable interfaces are LTR.
      .environment(\.layoutDirection, .leftToRight)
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
