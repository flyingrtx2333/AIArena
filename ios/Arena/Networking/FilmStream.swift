import AVFoundation
import UniformTypeIdentifiers

/// Public media uses a same-site referrer on every byte range, including seeks.
// The loader delegate and all access to jobs run on the same serial queue.
final class FilmStream: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
  private let url: URL
  private let length: Int64
  private let session: URLSession
  private let queue = DispatchQueue(label: "arena.film")
  private var jobs: [ObjectIdentifier: Task<Void, Never>] = [:]
  private static let referer = Hub.origin.absoluteString + "/"
  private static func request(_ url: URL, _ range: String) -> URLRequest {
    var request = URLRequest(url: url)
    request.setValue(range, forHTTPHeaderField: "Range")
    request.setValue(referer, forHTTPHeaderField: "Referer")
    return request
  }
  static func open(_ film: Highlight) async throws -> FilmStream {
    guard film.supported else { throw ArenaError.invalid }
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = 20
    let session = URLSession(configuration: config)
    let endpoint = Hub.origin.appendingPathComponent("media/\(film.id).mp4")
    let (_, raw) = try await session.data(for: request(endpoint, "bytes=0-1"))
    guard let response = raw as? HTTPURLResponse, response.statusCode == 206,
      let url = response.url, url.scheme == "https",
      url.host == Hub.origin.host,
      let size = response.value(forHTTPHeaderField: "Content-Range")?.split(separator: "/").last,
      let length = Int64(size), length > 0
    else { throw ArenaError.missing }
    return FilmStream(url, length, session)
  }
  private init(_ url: URL, _ length: Int64, _ session: URLSession) {
    self.url = url
    self.length = length
    self.session = session
    super.init()
  }
  func makePlayer() -> AVPlayer {
    let asset = AVURLAsset(url: URL(string: "arena-film://local/clip.mp4")!)
    asset.resourceLoader.setDelegate(self, queue: queue)
    return AVPlayer(playerItem: AVPlayerItem(asset: asset))
  }
  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest
  ) -> Bool {
    if let info = request.contentInformationRequest {
      info.contentType = UTType.mpeg4Movie.identifier
      info.contentLength = length
      info.isByteRangeAccessSupported = true
    }
    guard let data = request.dataRequest else {
      request.finishLoading()
      return true
    }
    let id = ObjectIdentifier(request)
    let offset = max(data.currentOffset, data.requestedOffset)
    let end =
      data.requestsAllDataToEndOfResource
      ? length : min(length, data.requestedOffset + Int64(data.requestedLength))
    jobs[id] = Task { [weak self, session, url, queue] in
      var start = offset
      do {
        while start < end {
          try Task.checkCancellation()
          let last = min(start + 2_097_152, end) - 1
          let (bytes, response) = try await session.data(
            for: Self.request(url, "bytes=\(start)-\(last)"))
          guard let http = response as? HTTPURLResponse, http.statusCode == 206,
            bytes.count == last - start + 1,
            http.value(forHTTPHeaderField: "Content-Range")?.hasPrefix("bytes \(start)-\(last)/")
              == true
          else { throw ArenaError.invalid }
          try Task.checkCancellation()
          queue.sync { if !request.isCancelled { data.respond(with: bytes) } }
          start = last + 1
        }
        queue.async { [weak self] in
          self?.jobs[id] = nil
          if !request.isCancelled { request.finishLoading() }
        }
      } catch {
        queue.async { [weak self] in
          self?.jobs[id] = nil
          if !request.isCancelled { request.finishLoading(with: error) }
        }
      }
    }
    return true
  }
  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest
  ) {
    jobs.removeValue(forKey: ObjectIdentifier(request))?.cancel()
  }
  deinit { session.invalidateAndCancel() }
}
