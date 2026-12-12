import Foundation

/// A bounded, cancellable transfer. Redirects and session cookies are never followed.
final class LegacyAudioDownload: NSObject, URLSessionDataDelegate {
  private let maximum = 50 * 1024 * 1024
  private let url: URL
  private let progress: (Int, Int) -> Void
  private let completion: (Result<[String: Any], Error>) -> Void
  private var session: URLSession?
  private var task: URLSessionDataTask?
  private var bytes = Data()
  private var expected = 0
  private var mime = "application/octet-stream"
  private let lock = NSLock()
  private var finished = false
  private var reportedAt = Date.distantPast

  init(url: URL, progress: @escaping (Int, Int) -> Void, completion: @escaping (Result<[String: Any], Error>) -> Void) {
    self.url = url; self.progress = progress; self.completion = completion
  }
  func start() {
    lock.lock()
    if finished { lock.unlock(); return }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    configuration.httpCookieStorage = nil
    configuration.urlCredentialStorage = nil
    configuration.timeoutIntervalForRequest = 120
    configuration.timeoutIntervalForResource = 120
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    let queue = OperationQueue(); queue.maxConcurrentOperationCount = 1
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    self.session = session
    var request = URLRequest(url: url); request.httpShouldHandleCookies = false
    task = session.dataTask(with: request); task?.resume()
    lock.unlock()
  }
  func cancel() { finish(.failure(error("下载已暂停。"))) }
  private func error(_ message: String) -> NSError { NSError(domain: "YinxinleDownload", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
  private func finish(_ result: Result<[String: Any], Error>) {
    lock.lock(); if finished { lock.unlock(); return }; finished = true
    let activeTask = task, activeSession = session
    task = nil; session = nil
    lock.unlock()
    activeTask?.cancel(); activeSession?.invalidateAndCancel(); completion(result)
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil); finish(.failure(error("音频链接发生跳转，请使用最终 HTTPS 文件直链。")))
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
      completionHandler(.cancel); finish(.failure(error("下载失败（HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0)），可重试。"))); return
    }
    expected = max(0, Int(response.expectedContentLength))
    if expected > maximum { completionHandler(.cancel); finish(.failure(error("单首离线音频不能超过 50 MiB。"))); return }
    mime = response.mimeType ?? "application/octet-stream"
    if mime.hasPrefix("text/") || ["application/json", "application/xml", "application/pdf"].contains(mime) {
      completionHandler(.cancel); finish(.failure(error("链接返回了网页或文本，请使用音频文件直链。"))); return
    }
    completionHandler(.allow)
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock(); let stopped = finished; lock.unlock(); if stopped { return }
    guard bytes.count + data.count <= maximum else { finish(.failure(error("单首离线音频不能超过 50 MiB。"))); return }
    bytes.append(data)
    if Date().timeIntervalSince(reportedAt) >= 0.1 { reportedAt = Date(); progress(bytes.count, expected) }
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError failure: Error?) {
    lock.lock(); let stopped = finished; lock.unlock(); if stopped { return }
    if let failure = failure { finish(.failure(failure)); return }
    guard !bytes.isEmpty && (expected == 0 || bytes.count == expected) else { finish(.failure(error("音频文件未完整下载，请重试。"))); return }
    progress(bytes.count, bytes.count)
    finish(.success(["base64": bytes.base64EncodedString(), "bytes": bytes.count, "mime": mime]))
  }
}
