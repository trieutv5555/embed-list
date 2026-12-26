import Foundation

/// Một lượt tải từ máy chủ gốc, đọc dần từng khúc. Bên đọc chậm thì tạm ngừng kéo, để không dồn cả đoạn phim vào RAM.
final class Download: @unchecked Sendable {
    /// Đệm quá `high` thì ngừng kéo, bên đọc lấy hết đệm thì kéo tiếp.
    private static let high = 1 << 20

    private let task: URLSessionDataTask
    private let lock = NSLock()
    private var response: HTTPURLResponse?
    private var buffer = Data()
    private var paused = false
    private var ended = false
    private var error: Error?
    private var waiter: CheckedContinuation<Void, Never>?

    fileprivate init(_ task: URLSessionDataTask) { self.task = task }

    func cancel() { task.cancel() }

    /// Chờ máy chủ trả lời phần đầu.
    func head() async throws -> HTTPURLResponse {
        while true {
            let (r, done, e) = locked { (response, ended, error) }
            if let r { return r }
            if done { throw e ?? URLError(.badServerResponse) }
            await change { self.response != nil }
        }
    }

    /// Những gì vừa tải về, nil khi hết. Mạng đứt giữa chừng thì báo lỗi, không coi như đã hết.
    func next() async throws -> Data? {
        while true {
            let (d, done, e, wake): (Data, Bool, Error?, Bool) = locked {
                let d = buffer, wake = paused
                buffer = Data()
                paused = false
                return (d, ended, error, wake)
            }
            if wake { task.resume() }
            if !d.isEmpty { return d }
            if let e { throw e }
            if done { return nil }
            await change { !self.buffer.isEmpty }
        }
    }

    private func locked<T>(_ f: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return f()
    }

    /// Ngủ tới khi có gì mới. Việc phục vụ bị huỷ thì huỷ luôn lượt tải, URLSession sẽ báo kết thúc và đánh thức ở đây.
    private func change(_ ready: () -> Bool) async {
        await withTaskCancellationHandler {
            await withCheckedContinuation { c in
                let now = locked { () -> Bool in
                    if ready() || ended { return true }
                    waiter = c
                    return false
                }
                if now { c.resume() }
            }
        } onCancel: { task.cancel() }
    }

    private func update(_ f: () -> Void) {
        let w = locked { () -> CheckedContinuation<Void, Never>? in
            f()
            defer { waiter = nil }
            return waiter
        }
        w?.resume()
    }

    // MARK: URLSession gọi, lần lượt từng việc một

    fileprivate func got(_ r: HTTPURLResponse?) { update { response = r } }

    fileprivate func got(_ d: Data) {
        var full = false
        update {
            buffer.append(d)
            if buffer.count >= Self.high, !paused { paused = true; full = true }
            // Ngừng ngay trong khoá, để bên đọc không kịp kéo tiếp trước khi lệnh ngừng tới nơi.
            if full { task.suspend() }
        }
    }

    fileprivate func finish(_ e: Error?) { update { ended = true; error = e } }
}

/// Phiên tải riêng của một trạm chuyển tiếp. Không ghi phim xuống bộ nhớ tạm của hệ thống.
final class Loader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var session: URLSession!
    private var all: [Int: Download] = [:]
    private var closed = false

    override init() {
        super.init()
        let c = URLSessionConfiguration.default
        c.urlCache = nil
        c.httpMaximumConnectionsPerHost = 8
        session = URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }

    /// nil khi trạm đã tắt: tạo lượt tải trên phiên đã đóng sẽ làm sập app.
    func start(_ r: URLRequest) -> Download? {
        lock.lock()
        defer { lock.unlock() }
        guard !closed else { return nil }
        let t = session.dataTask(with: r), d = Download(t)
        all[t.taskIdentifier] = d
        t.resume()
        return d
    }

    /// Huỷ mọi lượt đang tải. Phiên giữ chặt `Loader` tới khi gọi hàm này.
    func close() {
        lock.lock()
        defer { lock.unlock() }
        guard !closed else { return }
        closed = true
        session.invalidateAndCancel()
    }

    private func find(_ t: URLSessionTask, remove: Bool = false) -> Download? {
        lock.lock()
        defer { lock.unlock() }
        return remove ? all.removeValue(forKey: t.taskIdentifier) : all[t.taskIdentifier]
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        find(dataTask)?.got(response as? HTTPURLResponse)
        completionHandler(response is HTTPURLResponse ? .allow : .cancel)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { find(dataTask)?.got(data) }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) { find(task, remove: true)?.finish(error) }
}
