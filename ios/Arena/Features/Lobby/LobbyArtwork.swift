import AVFoundation
import SwiftUI

// One silent local loop owns the visible stage, or the whole game directory.
// Never start gameplay, claim the audio session, or stream a clip from the hub.
private final class LobbyLoop {
  let player = AVQueuePlayer()
  private let looper: AVPlayerLooper

  init(asset: AVAsset) {
    player.isMuted = true
    player.preventsDisplaySleepDuringVideoPlayback = false
    player.allowsExternalPlayback = false
    looper = AVPlayerLooper(player: player, templateItem: AVPlayerItem(asset: asset))
    player.play()
  }

  func stop() {
    player.pause()
    looper.disableLooping()
    player.removeAllItems()
  }
}

struct LobbyMotion<Content: View>: View {
  let name: String
  var enabled = true
  @ViewBuilder var content: (AVPlayer?) -> Content
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var visible = false
  @State private var loop: LobbyLoop?

  var body: some View {
    let active = visible && enabled && phase == .active && !reduced
    content(active ? loop?.player : nil)
      .onGeometryChange(for: Bool.self) { geo in
        guard let viewport = geo.bounds(of: .scrollView) else { return true }
        return viewport.intersects(CGRect(origin: .zero, size: geo.size))
      } action: { visible = $0 }
      .task(id: active ? name : nil) {
        guard !Task.isCancelled else { return }
        stop()
        // Moto uses a live native PBR 3D SceneKit showcase on the home stage instead of a video loop.
        guard active, name != Game.moto.id,
          let url = Bundle.main.url(forResource: "stage-" + name, withExtension: "mp4")
        else { return }
        let asset = AVURLAsset(url: url)
        // AVPlayerLooper otherwise reads the duration synchronously on the UI thread.
        guard let duration = try? await asset.load(.duration), duration.seconds > 0,
          !Task.isCancelled else { return }
        loop = LobbyLoop(asset: asset)
      }
      .onDisappear { stop() }
  }

  private func stop() {
    loop?.stop()
    loop = nil
  }
}

struct LobbyArtwork: View {
  let game: Game
  let player: AVPlayer?
  var directory = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduced

  // Two-column atlas from render_lobby_motion.cjs, independent of the
  // server's catalog order and of which titles the current user can open.
  static let tiles: [Game] = [
    .mafia, .junqi, .tank, .tetris, .starorbit, .bubble, .tycoon, .mystery,
  ]

  var body: some View {
    Color.black.aspectRatio(540 / 268, contentMode: .fit)
      .overlay { Artwork(name: "stage-" + game.id) }
      .overlay {
        if game == .moto && !directory {
          MotoLobbyShowcaseView(active: phase == .active && !reduced)
        } else if let player {
          if !directory {
            PreviewLayer(player: player, tile: nil)
          } else if let tile = Self.tiles.firstIndex(of: game) {
            PreviewLayer(player: player, tile: tile)
          }
        }
      }
      .clipped().allowsHitTesting(false).accessibilityHidden(true)
  }
}

private struct PreviewLayer: UIViewRepresentable {
  let player: AVPlayer
  let tile: Int?

  final class Screen: UIView {
    let video = AVPlayerLayer()
    var tile: Int?

    override func layoutSubviews() {
      super.layoutSubviews()
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      if let tile {
        let w = bounds.width, h = bounds.height
        video.frame = CGRect(x: -CGFloat(tile % 2) * w, y: -CGFloat(tile / 2) * h,
          width: w * 2, height: h * CGFloat(LobbyArtwork.tiles.count / 2))
      } else {
        video.frame = bounds
      }
      CATransaction.commit()
    }
  }

  func makeUIView(context: Context) -> Screen {
    let view = Screen()
    view.isUserInteractionEnabled = false
    view.clipsToBounds = true
    view.video.videoGravity = tile == nil ? .resizeAspectFill : .resize
    view.layer.addSublayer(view.video)
    return view
  }

  func updateUIView(_ view: Screen, context: Context) {
    if view.tile != tile {
      view.tile = tile
      view.setNeedsLayout()
    }
    if view.video.player !== player { view.video.player = player }
  }

  static func dismantleUIView(_ view: Screen, coordinator: ()) {
    view.video.player = nil
  }
}
