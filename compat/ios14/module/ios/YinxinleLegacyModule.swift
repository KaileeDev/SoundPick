import ExpoModulesCore
import Foundation

public final class YinxinleLegacyModule: Module {
  private lazy var audio = LegacyAudioEngine { [weak self] payload in self?.sendEvent("audioStatus", payload) }
  private var audioID: String?
  private let downloadLock = NSLock()
  private var downloads: [String: LegacyAudioDownload] = [:]
  private var cancelledDownloads: [String: TimeInterval] = [:]

  public func definition() -> ModuleDefinition {
    Name("YinxinleLegacy")
    Constants {
      ["documentDirectory": FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].absoluteString,
       "cacheDirectory": FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].absoluteString]
    }
    Events("audioStatus", "downloadProgress")

    Function("fileInfo") { (value: String) -> [String: Any] in
      let url = try self.fileURL(value)
      var directory: ObjCBool = false
      let exists = FileManager.default.fileExists(atPath: url.path, isDirectory: &directory)
      let size = exists ? (try FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? 0 : 0
      return ["exists": exists, "size": size, "directory": directory.boolValue]
    }
    AsyncFunction("fileSHA256") { (value: String) -> String in
      try LegacyFileDigest.sha256(self.fileURL(value))
    }
    Function("readText") { (value: String) -> String in try String(contentsOf: self.fileURL(value), encoding: .utf8) }
    Function("readBase64") { (value: String) -> String in try Data(contentsOf: self.fileURL(value)).base64EncodedString() }
    Function("writeText") { (value: String, text: String) in
      try Data(text.utf8).write(to: self.fileURL(value), options: .atomic)
    }
    Function("writeBase64") { (value: String, text: String) in
      guard let data = Data(base64Encoded: text) else { throw self.failure("音频内容无法读取。") }
      try data.write(to: self.fileURL(value), options: .atomic)
    }
    Function("deleteFile") { (value: String) in
      let url = try self.fileURL(value)
      if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    }
    Function("moveFile") { (source: String, target: String) in
      try FileManager.default.moveItem(at: self.fileURL(source), to: self.fileURL(target))
    }
    Function("createDirectory") { (value: String, intermediates: Bool, idempotent: Bool) in
      let url = try self.fileURL(value)
      var isDirectory: ObjCBool = false
      if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) {
        guard idempotent && isDirectory.boolValue else { throw self.failure("目标路径已存在。") }
      } else { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: intermediates) }
    }
    Function("listDirectory") { (value: String) -> [[String: Any]] in
      try FileManager.default.contentsOfDirectory(at: self.fileURL(value), includingPropertiesForKeys: [.isDirectoryKey]).map { url in
        ["uri": url.absoluteString, "directory": try url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory ?? false]
      }
    }
    Function("availableSpace") { () -> Double in
      let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      return (try FileManager.default.attributesOfFileSystem(forPath: root.path)[.systemFreeSize] as? NSNumber)?.doubleValue ?? 0
    }

    Function("audioCreate") { (id: String, interval: Double) in self.audioID = id; self.audio.create(id: id, interval: interval) }
    Function("audioReplace") { (id: String, uri: String, generation: Int) in self.audio.replace(id: id, uri: uri, generation: generation) }
    Function("audioPlay") { (id: String) in self.audio.play(id: id) }
    Function("audioPause") { (id: String) in self.audio.pause(id: id) }
    Function("audioEconomy") { (id: String, enabled: Bool) in self.audio.setEconomy(id: id, enabled: enabled) }
    Function("audioVolume") { (id: String, volume: Double) in self.audio.setVolume(id: id, volume: volume) }
    Function("audioLockScreen") { (id: String, active: Bool, metadata: [String: Any]) in self.audio.setLockScreen(id: id, active: active, metadata: metadata) }
    Function("audioDispose") { (id: String) in self.audio.dispose(id: id) }
    AsyncFunction("audioSeek") { (id: String, seconds: Double, beforeMs: Double, afterMs: Double, promise: Promise) in
      self.audio.seek(id: id, seconds: seconds, beforeMs: beforeMs, afterMs: afterMs) { promise.resolve($0) }
    }
    AsyncFunction("setAudioMode") { (promise: Promise) in
      DispatchQueue.main.async { do { try self.audio.activateSession(); promise.resolve() } catch { promise.reject(error) } }
    }

    AsyncFunction("receiveAudio") { (id: String, value: String, promise: Promise) in
      guard let url = URL(string: value), url.scheme?.lowercased() == "https" else { throw self.failure("离线保存需要 HTTPS 音频文件直链。") }
      let request = LegacyAudioDownload(url: url, progress: { [weak self] received, total in
        DispatchQueue.main.async { self?.sendEvent("downloadProgress", ["id": id, "received": received, "total": total]) }
      }, completion: { [weak self] result in
        if let owner = self { owner.downloadLock.lock(); owner.downloads.removeValue(forKey: id); owner.downloadLock.unlock() }
        switch result {
        case .success(let data): promise.resolve(data)
        case .failure(let error): promise.reject(error)
        }
      })
      self.downloadLock.lock()
      let alreadyCancelled = self.cancelledDownloads.removeValue(forKey: id) != nil
      if !alreadyCancelled { self.downloads[id] = request }
      self.downloadLock.unlock()
      if alreadyCancelled { promise.reject("ERR_DOWNLOAD_CANCELLED", "下载已暂停。"); return }
      request.start()
    }
    Function("cancelDownload") { (id: String) in
      self.downloadLock.lock()
      let request = self.downloads[id]
      if request == nil {
        let now = Date().timeIntervalSince1970
        self.cancelledDownloads = self.cancelledDownloads.filter { $0.value > now }
        self.cancelledDownloads[id] = now + 120
      }
      self.downloadLock.unlock()
      request?.cancel()
    }
    OnDestroy {
      if let id = self.audioID { self.audio.dispose(id: id) }
      self.downloadLock.lock(); let requests = Array(self.downloads.values); self.downloads.removeAll(); self.downloadLock.unlock()
      requests.forEach { $0.cancel() }
    }
  }
  private func fileURL(_ value: String) throws -> URL {
    guard let url = URL(string: value), url.isFileURL else { throw failure("文件路径无效。") }
    return url.standardizedFileURL
  }
  private func failure(_ message: String) -> NSError { NSError(domain: "YinxinleLegacy", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
}
