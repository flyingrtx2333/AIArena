import AVFoundation
import UniformTypeIdentifiers

/// Same-origin requests only. The resource loader and HTTP callbacks share a
/// serial queue so a cancelled seek cannot append data to the next request.
final class FilmStream: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
  private let url: URL
  private let length: Int64
  private let session: URLSession
  private let ranges: FilmRanges
  private static let referer = Hub.origin.absoluteString + "/"

  fileprivate static func request(_ url: URL, _ range: String) -> URLRequest {
    var request = URLRequest(url: url)
    request.setValue(range, forHTTPHeaderField: "Range")
    request.setValue(referer, forHTTPHeaderField: "Referer")
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    return request
  }

  static func open(_ film: Highlight, original: Bool) async throws -> FilmStream {
    guard let endpoint = film.mediaURL(original: original) else { throw ArenaError.invalid }
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = 25
    let ranges = FilmRanges()
    let callbacks = OperationQueue()
    callbacks.maxConcurrentOperationCount = 1
    callbacks.underlyingQueue = ranges.queue
    let session = URLSession(configuration: config, delegate: ranges, delegateQueue: callbacks)
    do {
      let (head, raw) = try await session.data(for: request(endpoint, "bytes=0-1"))
      guard let response = raw as? HTTPURLResponse, let url = response.url,
        url.scheme == "https", url.host == Hub.origin.host, url.port == Hub.origin.port,
        head.count == 2,
        let size = response.value(forHTTPHeaderField: "Content-Range")?.split(separator: "/").last,
        let length = Int64(size), length >= 2,
        valid(response, range: 0..<2, length: length)
      else { throw ArenaError.missing }
      return FilmStream(url, length, session, ranges)
    } catch {
      session.invalidateAndCancel()
      throw error
    }
  }

  static func valid(_ response: HTTPURLResponse, range: Range<Int64>, length: Int64) -> Bool {
    response.statusCode == 206 && !range.isEmpty && range.lowerBound >= 0 && range.upperBound <= length
      && response.value(forHTTPHeaderField: "Content-Range")
        == "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(length)"
  }

  private init(_ url: URL, _ length: Int64, _ session: URLSession, _ ranges: FilmRanges) {
    self.url = url
    self.length = length
    self.session = session
    self.ranges = ranges
    super.init()
  }
  func makePlayer() -> AVPlayer {
    let asset = AVURLAsset(url: URL(string: "arena-film://local/clip.mp4")!)
    asset.resourceLoader.setDelegate(self, queue: ranges.queue)
    let item = AVPlayerItem(asset: asset)
    item.preferredForwardBufferDuration = 4
    return AVPlayer(playerItem: item)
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
    let offset = max(data.currentOffset, data.requestedOffset)
    let end = data.requestsAllDataToEndOfResource
      ? length : min(length, data.requestedOffset + Int64(data.requestedLength))
    guard offset >= 0, offset < end else {
      request.finishLoading()
      return true
    }
    ranges.load(request, session: session, url: url, offset: offset, end: end, length: length)
    return true
  }
  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest
  ) {
    ranges.cancel(request)
  }
  deinit { session.invalidateAndCancel() }
}

// URLSession retains its delegate until invalidation. Keep it separate from
// FilmStream, which owns the session and ends it on dismissal or retry.
private final class FilmRanges: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  let queue = DispatchQueue(label: "arena.film")
  private struct Read {
    let request: AVAssetResourceLoadingRequest
    let task: URLSessionDataTask
    let range: Range<Int64>
    let end, length: Int64
    let retries: Int
    var next: Int64
  }
  private var reads = [Int: Read]()

  func load(_ request: AVAssetResourceLoadingRequest, session: URLSession, url: URL,
            offset: Int64, end: Int64, length: Int64, retries: Int = 2) {
    // Bound speculative traffic on seek. Deliver each packet immediately,
    // including the first few KB containing MP4 metadata.
    let range = offset..<min(offset + 2_097_152, end)
    let task = session.dataTask(with: FilmStream.request(url, "bytes=\(offset)-\(range.upperBound - 1)"))
    reads[task.taskIdentifier] = Read(request: request, task: task, range: range, end: end,
                                      length: length, retries: retries, next: offset)
    task.resume()
  }

  func cancel(_ request: AVAssetResourceLoadingRequest) {
    if let id = reads.first(where: { $0.value.request === request })?.key {
      reads.removeValue(forKey: id)?.task.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  completionHandler: @escaping (URLRequest?) -> Void) {
    guard let url = request.url, url.scheme == "https", url.host == Hub.origin.host,
          url.port == Hub.origin.port, url.user == nil, url.password == nil,
          let range = task.originalRequest?.value(forHTTPHeaderField: "Range")
    else { completionHandler(nil); return }
    completionHandler(FilmStream.request(url, range))
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let read = reads[dataTask.taskIdentifier], let http = response as? HTTPURLResponse,
          FilmStream.valid(http, range: read.range, length: read.length)
    else { completionHandler(.cancel); return }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let id = dataTask.taskIdentifier
    guard let read = reads[id], !read.request.isCancelled else { dataTask.cancel(); return }
    guard data.count <= read.range.upperBound - read.next else {
      reads[id] = nil
      dataTask.cancel()
      read.request.finishLoading(with: ArenaError.invalid)
      return
    }
    reads[id]?.next += Int64(data.count)
    read.request.dataRequest?.respond(with: data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let read = reads.removeValue(forKey: task.taskIdentifier), !read.request.isCancelled else { return }
    if read.next != read.range.upperBound {
      let code = (error as? URLError)?.code
      let transient = error == nil || code == .networkConnectionLost || code == .timedOut
      guard transient, read.retries > 0, let url = task.originalRequest?.url else {
        read.request.finishLoading(with: error ?? ArenaError.invalid)
        return
      }
      // Already delivered bytes belong to AVPlayer. Resume at the first missing byte.
      load(read.request, session: session, url: url, offset: read.next, end: read.end,
           length: read.length, retries: read.retries - 1)
    } else if let error { read.request.finishLoading(with: error) }
    else if read.next < read.end, let url = task.currentRequest?.url {
      load(read.request, session: session, url: url, offset: read.next, end: read.end, length: read.length)
    } else { read.request.finishLoading() }
  }
}
