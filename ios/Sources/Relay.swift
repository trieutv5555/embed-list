import Foundation
import Network

/// Trạm chuyển tiếp trong máy (127.0.0.1) cho luồng HLS giấu video sau phần đầu của một file ảnh.
/// AVPlayer thấy ảnh thì không phát, nên app tải hộ và cắt bỏ phần ảnh. Làm giống src-tauri/src/relay.rs.
final class Relay: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "relay")
    private let headers: [String: String]
    private let cookies: [HTTPCookie]
    private let token = UUID().uuidString
    /// Đang phục vụ, để huỷ hết khi tắt trạm.
    private var works: [UUID: Task<Void, Never>] = [:]
    private var stopped = false
    private let lock = NSLock()
    private var links: [Link] = []
    private var index: [Link: Int] = [:]
    private var infos: [Int: Info] = [:]

    /// Phiên tải chung cho mọi trạm: giữ kết nối cho đoạn sau, không ghi phim xuống bộ nhớ tạm của hệ thống.
    private static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.urlCache = nil
        return URLSession(configuration: c)
    }()

    /// Một link gốc. `part` là khúc trong file gốc, khi nhiều đoạn phim nằm chung một file.
    private struct Link: Hashable {
        let url: URL
        let part: Part?
    }

    private struct Part: Hashable {
        let at: Int, size: Int
    }

    /// Điều đã biết về một đoạn sau lần tải đầu: ảnh giả dài bao nhiêu, phần còn lại dài bao nhiêu.
    private struct Info {
        let skip: Int, len: Int, type: String
    }

    // MARK: Nhận dạng

    static func isImage(_ b: [UInt8]) -> Bool {
        let magic: [[UInt8]] = [[0x89, 0x50, 0x4E, 0x47], [0xFF, 0xD8, 0xFF], Array("GIF8".utf8), Array("BM".utf8), Array("RIFF".utf8)]
        return magic.contains { b.starts(with: $0) }
    }

    /// Số byte ảnh giả đứng trước video MPEG-TS. Gói TS dài 188 byte, gói nào cũng mở đầu bằng 0x47.
    static func fakeImage(_ b: [UInt8]) -> Int? {
        guard b.count > 377, isImage(b) else { return nil }
        // Ảnh giả luôn nhỏ, không cần tìm hết cả file.
        for i in 1..<min(b.count - 376, 256 << 10) where b[i] == 0x47 && b[i + 188] == 0x47 && b[i + 376] == 0x47 { return i }
        return nil
    }

    static func isHLS(_ b: [UInt8]) -> Bool {
        var s = Substring(String(decoding: b.prefix(64), as: UTF8.self))
        while s.unicodeScalars.first == "\u{FEFF}" { s.unicodeScalars.removeFirst() }
        return s.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("#EXTM3U")
    }

    private static func request(_ url: URL, _ headers: [String: String], _ cookies: [HTTPCookie]) -> URLRequest {
        var r = URLRequest(url: url, timeoutInterval: 20)
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        let host = url.host ?? ""
        let mine = cookies.filter { c in
            let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
            return (host == d || host.hasSuffix("." + d)) && url.path.hasPrefix(c.path) && (!c.isSecure || url.scheme == "https")
        }
        if !mine.isEmpty { r.setValue(mine.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie") }
        return r
    }

    enum Kind { case other, hls, fake }

    /// Đuôi quen thuộc của file phim, không cần xem nội dung.
    static func plainFile(_ url: URL) -> Bool {
        ["mpd", "mp4", "mkv", "webm", "flv", "ts", "mov", "m4v"].contains(url.pathExtension.lowercased())
    }

    /// Trang dẫn tới + hai phần cuối tên miền: kho phim hay đổi tên máy con nhưng cách giấu thì như nhau.
    static func site(_ url: URL, _ headers: [String: String]) -> String {
        let from = headers["Referer"].flatMap { URL(string: $0)?.host } ?? ""
        let host = url.host ?? ""
        if host.allSatisfy({ $0.isNumber || $0 == "." }) { return from + " " + host }
        return from + " " + host.split(separator: ".").suffix(2).joined(separator: ".")
    }

    /// Xem luồng là gì trong một lượt: danh sách phát rồi vài KB của đoạn đầu tiên.
    static func inspect(_ url: URL, _ headers: [String: String], _ cookies: [HTTPCookie]) async -> Kind {
        var link = url, kind = Kind.other
        for _ in 0..<3 {
            var r = request(link, headers, cookies)
            r.timeoutInterval = 8
            guard let (bytes, res) = try? await URLSession.shared.bytes(for: r) else { return kind }
            defer { bytes.task.cancel() }
            guard let http = res as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return kind }
            var b: [UInt8] = []
            var next: URL?
            do {
                for try await x in bytes {
                    b.append(x)
                    // Danh sách phát: dừng ngay khi thấy link đầu tiên. File khác: 4 KB, ảnh thì tới 64 KB.
                    if x == 10, isHLS(b) {
                        next = firstLink(b, http.url ?? link)
                        if next != nil { break }
                    }
                    if b.count >= 65536 || (b.count >= 4096 && b.count % 4096 == 0 && !isHLS(b) && (!isImage(b) || fakeImage(b) != nil)) { break }
                }
            } catch { return kind }
            guard isHLS(b) else { return kind == .hls && fakeImage(b) != nil ? .fake : kind }
            kind = .hls
            guard let to = next ?? firstLink(b + [10], http.url ?? link) else { return kind }
            link = to
        }
        return kind
    }

    /// Link trong dòng vừa đọc xong, nếu dòng đó không phải chú thích.
    private static func firstLink(_ b: [UInt8], _ base: URL) -> URL? {
        let line = b.dropLast().split(separator: 10, omittingEmptySubsequences: false).last ?? []
        let t = String(decoding: line, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty || t.contains("#EXT") || t.hasPrefix("#") ? nil : URL(string: t, relativeTo: base)?.absoluteURL
    }

    // MARK: Chạy

    init(_ headers: [String: String], _ cookies: [HTTPCookie]) throws {
        self.headers = headers
        self.cookies = cookies
        let p = NWParameters.tcp
        p.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        listener = try NWListener(using: p)
    }

    /// Trả về địa chỉ thay cho `url`.
    func start(_ url: URL) async throws -> URL {
        listener.newConnectionHandler = { [weak self] c in
            guard let self else { return c.cancel() }
            c.start(queue: self.queue)
            self.receive(c, Data())
        }
        let port: UInt16 = try await withCheckedThrowingContinuation { done in
            var waiting = true
            listener.stateUpdateHandler = { [weak self] state in
                guard waiting else { return }
                switch state {
                case .ready:
                    waiting = false
                    done.resume(returning: self?.listener.port?.rawValue ?? 0)
                case .failed(let e):
                    waiting = false
                    done.resume(throwing: e)
                case .cancelled:
                    waiting = false
                    done.resume(throwing: AppError("Trạm phát đã tắt"))
                default: break
                }
            }
            listener.start(queue: queue)
        }
        guard let u = URL(string: "http://127.0.0.1:\(port)\(path(url, nil, "m3u8"))") else { throw AppError("Không mở được trạm phát") }
        return u
    }

    /// Tắt trạm và huỷ mọi thứ đang tải.
    func stop() {
        listener.cancel()
        lock.lock()
        stopped = true
        let all = Array(works.values)
        works = [:]
        lock.unlock()
        for w in all { w.cancel() }
    }

    deinit { stop() }

    private func path(_ url: URL, _ part: Part?, _ ext: String) -> String {
        let link = Link(url: url, part: part)
        lock.lock()
        defer { lock.unlock() }
        let n = index[link] ?? links.count
        if n == links.count { links.append(link); index[link] = n }
        return "/\(token)/\(n).\(ext)"
    }

    private func link(_ path: String) -> (Int, Link, Info?)? {
        let p = path.split(separator: "/")
        guard p.count == 2, p[0] == token, let n = p[1].split(separator: ".").first.flatMap({ Int($0) }) else { return nil }
        lock.lock()
        defer { lock.unlock() }
        return links.indices.contains(n) ? (n, links[n], infos[n]) : nil
    }

    private func learn(_ n: Int, _ info: Info) {
        lock.lock()
        defer { lock.unlock() }
        infos[n] = info
    }

    private func receive(_ c: NWConnection, _ got: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, ended, error in
            guard let self, error == nil else { return c.cancel() }
            let all = got + (data ?? Data())
            if all.range(of: Data("\r\n\r\n".utf8)) != nil {
                let text = String(decoding: all, as: UTF8.self)
                self.begin(c, text)
            } else if ended || all.count > 16384 {
                c.cancel()
            } else {
                self.receive(c, all)
            }
        }
    }

    private func begin(_ c: NWConnection, _ request: String) {
        let id = UUID()
        lock.lock()
        defer { lock.unlock() }
        guard !stopped else { return c.cancel() }
        let work = Task {
            await self.serve(c, request)
            self.end(id)
        }
        works[id] = work
        Self.watch(c, work)
    }

    private func end(_ id: UUID) {
        lock.lock()
        defer { lock.unlock() }
        works[id] = nil
    }

    /// Trình phát ngắt kết nối thì ngừng phục vụ, lượt tải từ máy chủ gốc cũng huỷ theo.
    private static func watch(_ c: NWConnection, _ work: Task<Void, Never>) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 4096) { _, _, ended, error in
            if ended || error != nil {
                work.cancel()
                c.cancel()
            } else {
                watch(c, work)
            }
        }
    }

    /// Gửi một khúc rồi chờ trình phát nhận, để không đọc trước quá nhiều. false khi trình phát đã ngắt.
    private static func send(_ c: NWConnection, _ d: Data) async -> Bool {
        await withCheckedContinuation { done in
            c.send(content: d, completion: .contentProcessed { done.resume(returning: $0 == nil) })
        }
    }

    /// Nội dung đang tải, đọc tới đâu hệ thống kéo tới đó nên không dồn cả đoạn phim vào RAM. `buf` là phần đã đọc mà chưa dùng.
    /// Đo trên macOS: `URLSessionTask.suspend()` có lúc bị bỏ qua, còn `AsyncBytes` luôn ngừng kéo khi không ai đọc.
    private final class Body {
        private var from: URLSession.AsyncBytes.Iterator
        var buf = Data()
        init(_ from: URLSession.AsyncBytes) { self.from = from.makeAsyncIterator() }

        /// Đọc thêm một khúc vào `buf`, false khi hết. Mạng đứt giữa chừng thì báo lỗi, không coi như đã hết.
        func more() async throws -> Bool {
            var it = from
            var d: [UInt8] = []
            d.reserveCapacity(32 << 10)
            while d.count < 32 << 10, let x = try await it.next() { d.append(x) }
            from = it
            if buf.isEmpty { buf = Data(d) } else { buf.append(contentsOf: d) }
            return !d.isEmpty
        }
        func skip(_ n: Int) async throws {
            var n = n
            while n > buf.count {
                n -= buf.count
                buf = Data()
                guard try await more() else { throw URLError(.networkConnectionLost) }
            }
            buf = buf.dropFirst(n)
        }
        /// Đọc phần đầu, đủ để biết đây là gì.
        func head() async throws {
            while buf.count < 1024 || (buf.count < 256 << 10 && isImage([UInt8](buf.prefix(8))) && fakeImage([UInt8](buf)) == nil) {
                guard try await more() else { return }
            }
        }
        /// Đọc tới hết hoặc tới khi đủ `max` byte. true nếu đã hết.
        func fill(_ max: Int) async throws -> Bool {
            while buf.count <= max { guard try await more() else { return true } }
            return false
        }
        /// Gửi tiếp đúng `left` byte, nil là tới hết.
        func send(_ c: NWConnection, _ left: Int?) async throws {
            var left = left ?? Int.max
            while left > 0 {
                if buf.isEmpty {
                    guard try await more() else {
                        if left > Int.max / 2 { break } // Không biết trước độ dài: hết là xong.
                        throw URLError(.networkConnectionLost)
                    }
                }
                let d = buf.prefix(left)
                buf = buf.dropFirst(d.count)
                left -= d.count
                guard await Relay.send(c, d) else { throw CancellationError() }
            }
        }
    }

    /// Gửi phần đầu rồi truyền dần nội dung. Hỏng giữa chừng thì cắt ngang, để trình phát biết là thiếu mà xin lại.
    private func stream(_ c: NWConnection, _ status: String, _ headers: [String], _ body: Body, _ left: Int?) async {
        let h = (["HTTP/1.1 " + status] + headers + (left.map { ["Content-Length: \($0)"] } ?? []) + ["Connection: close"]).joined(separator: "\r\n") + "\r\n\r\n"
        do {
            guard await Self.send(c, Data(h.utf8)) else { throw CancellationError() }
            try await body.send(c, left)
            c.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
        } catch {
            c.forceCancel()
        }
    }

    private func reply(_ c: NWConnection, _ status: String, _ headers: [String], _ body: Data) {
        let h = (["HTTP/1.1 " + status] + headers + ["Content-Length: \(body.count)", "Connection: close"]).joined(separator: "\r\n") + "\r\n\r\n"
        c.send(content: Data(h.utf8) + body, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
    }

    /// Chỉ nhận chữ số, khác `Int("+5")`.
    private static func number(_ s: some StringProtocol) -> Int? {
        !s.isEmpty && s.utf8.allSatisfy { $0 >= 48 && $0 <= 57 } ? Int(s) : nil
    }

    enum Ask: Equatable { case all, outside, part(Int, Int) }

    /// Range mà trình phát xin, tính trong nội dung dài `len`.
    /// Kiểu lạ (nhiều khúc, ngược đầu đuôi) thì coi như không có, đúng theo RFC 9110.
    static func within(_ range: String?, _ len: Int) -> Ask {
        guard let range, range.hasPrefix("bytes=") else { return .all }
        let p = range.dropFirst(6).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard p.count == 2 else { return .all }
        let a = number(p[0]), b = number(p[1])
        if p[0].isEmpty {
            guard let b else { return .all }
            return b == 0 || len == 0 ? .outside : .part(max(0, len - b), len - 1)
        }
        guard let a, b != nil || p[1].isEmpty, b.map({ $0 >= a }) ?? true else { return .all }
        return a >= len ? .outside : .part(a, min(b ?? len - 1, len - 1))
    }

    /// Đọc `dài@vị trí` của EXT-X-BYTERANGE. Không ghi vị trí thì nối tiếp khúc trước của cùng file.
    private static func byteRange(_ v: some StringProtocol) -> (size: Int, at: Int?)? {
        let p = v.trimmingCharacters(in: .whitespaces).split(separator: "@", maxSplits: 1, omittingEmptySubsequences: false)
        guard let first = p.first, let n = number(first), n > 0 else { return nil }
        guard p.count > 1 else { return (n, nil) }
        guard let at = number(p[1]), at <= Int.max - n else { return nil }
        return (n, at)
    }

    /// Đọc `Content-Range: bytes 5-9/100` thành (5, 9).
    private static func contentRange(_ res: HTTPURLResponse) -> (Int, Int)? {
        guard let v = res.value(forHTTPHeaderField: "Content-Range"), v.hasPrefix("bytes "),
              let p = v.dropFirst(6).split(separator: "/").first?.split(separator: "-"), p.count == 2,
              let a = number(p[0]), let b = number(p[1]), b >= a, b < Int.max else { return nil }
        return (a, b)
    }

    /// Độ dài máy chủ báo. Nội dung nén được giải ra dài hơn con số đó nên coi như không biết.
    private static func length(_ res: HTTPURLResponse) -> Int? {
        let packed = res.value(forHTTPHeaderField: "Content-Encoding").map { !$0.isEmpty && $0.lowercased() != "identity" } ?? false
        return packed || res.expectedContentLength < 0 ? nil : Int(res.expectedContentLength)
    }

    private func serve(_ c: NWConnection, _ request: String) async {
        let lines = request.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ")
        guard first.count > 1, first[0] == "GET", let (n, link, info) = link(String(first[1])) else { return reply(c, "404 Not Found", [], Data()) }
        let want = lines.dropFirst().first { $0.lowercased().hasPrefix("range:") }.map { $0.dropFirst(6).trimmingCharacters(in: .whitespaces) }

        // Vị trí trong file gốc cần tải. Đã biết ảnh giả dài bao nhiêu thì xin đúng khúc, chưa biết thì phải đọc từ đầu.
        let lead = link.part?.at ?? 0
        var span = link.part.map { ($0.at, $0.at + $0.size - 1) }
        var jump: (Int, Int)?
        if let info {
            switch Self.within(want, info.len) {
            case .outside: return outside(c, info.len)
            case .part(let from, let to) where from > 0:
                jump = (from, to)
                span = (lead + info.skip + from, lead + info.skip + to)
            default: break
            }
        }
        var ask = Self.request(link.url, headers, cookies)
        if let span { ask.setValue("bytes=\(span.0)-\(span.1)", forHTTPHeaderField: "Range") }
        guard let (bytes, res) = try? await Self.session.bytes(for: ask) else { return reply(c, "502 Bad Gateway", [], Data()) }
        // Xong việc, lỗi hay trình phát ngắt thì đều không tải nữa.
        defer { bytes.task.cancel() }
        guard let http = res as? HTTPURLResponse else { return reply(c, "502 Bad Gateway", [], Data()) }
        guard (200..<300).contains(http.statusCode) else { return reply(c, "\(http.statusCode) Error", [], Data()) }
        // Máy chủ lờ Range đi thì trả cả file từ đầu: tự bỏ phần thừa.
        let start = span?.0 ?? 0
        let got = http.statusCode == 206 ? Self.contentRange(http) : nil
        let extra = start - (http.statusCode == 206 ? got?.0 ?? start : 0)
        guard extra >= 0 else { return reply(c, "502 Bad Gateway", [], Data()) }
        let body = Body(bytes)
        do {
            try await body.skip(extra)
            if let jump, let info {
                return await stream(c, "206 Partial Content", ["Content-Type: " + info.type, "Content-Range: bytes \(jump.0)-\(jump.1)/\(info.len)"], body, jump.1 - jump.0 + 1)
            }
            try await body.head()
            if link.part == nil, Self.isHLS([UInt8](body.buf.prefix(64))) {
                guard try await body.fill(20 << 20) else { return reply(c, "502 Bad Gateway", [], Data()) }
                let text = rewrite(String(decoding: body.buf, as: UTF8.self), http.url ?? link.url)
                return reply(c, "200 OK", ["Content-Type: application/vnd.apple.mpegurl"], Data(text.utf8))
            }
            let skip = Self.fakeImage([UInt8](body.buf.prefix((256 << 10) + 377))) ?? 0
            let type = skip > 0 ? "video/mp2t" : http.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream"
            let max = (link.part?.size).map { Swift.max(0, $0 - skip) }
            try await body.skip(skip)
            // Phần xem được dài bao nhiêu, nếu máy chủ có cho biết.
            var len = (got.map { $0.1 - $0.0 + 1 } ?? (http.statusCode == 206 ? nil : Self.length(http))).map { Swift.max(0, $0 - extra - skip) }
            if len == nil, Self.within(want, Int.max) != .all, try await body.fill(8 << 20) {
                // Không biết độ dài mà trình phát xin một khúc: đoạn ngắn thì đọc hết cho biết, dài quá thì gửi tất cả.
                len = body.buf.count
            }
            if let l = len { len = min(l, max ?? l) }
            guard let len else { return await stream(c, "200 OK", ["Content-Type: " + type], body, max) }
            learn(n, Info(skip: skip, len: len, type: type))
            switch Self.within(want, len) {
            case .outside: outside(c, len)
            case .all: await stream(c, "200 OK", ["Content-Type: " + type, "Accept-Ranges: bytes"], body, len)
            case .part(let from, let to):
                try await body.skip(from)
                await stream(c, "206 Partial Content", ["Content-Type: " + type, "Content-Range: bytes \(from)-\(to)/\(len)"], body, to - from + 1)
            }
        } catch {
            reply(c, "502 Bad Gateway", [], Data())
        }
    }

    /// Xin khúc nằm ngoài nội dung.
    private func outside(_ c: NWConnection, _ len: Int) {
        reply(c, "416 Range Not Satisfiable", ["Content-Range: bytes */\(len)"], Data())
    }

    /// Viết lại mọi link trong danh sách phát để trình phát quay lại trạm này.
    /// Đoạn có BYTERANGE được tách thành địa chỉ riêng: vị trí ghi trong danh sách tính cả ảnh giả, còn trạm thì đã cắt ảnh.
    private func rewrite(_ text: String, _ base: URL) -> String {
        var ends: [URL: Int] = [:]
        func via(_ s: String, _ range: (size: Int, at: Int?)?, _ ext: String) -> String {
            guard let u = URL(string: s, relativeTo: base)?.absoluteURL, u.scheme == "http" || u.scheme == "https" else { return s }
            let part = range.map { Part(at: $0.at ?? ends[u] ?? 0, size: $0.size) }
            if let part { ends[u] = part.at + part.size }
            return path(u, part, ext)
        }
        var list = false
        var range: (size: Int, at: Int?)?
        var out: [String] = []
        for line in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
            var t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("#EXT-X-STREAM-INF") { list = true }
            if t.hasPrefix("#EXT-X-BYTERANGE:"), let v = Self.byteRange(t.dropFirst(17)) {
                range = v
                continue
            }
            if t.isEmpty || t.hasPrefix("#") || t.contains("#EXTM3U") {
                guard t.contains("URI=\"") else { out.append(line); continue }
                var own: (size: Int, at: Int?)?
                if let a = t.range(of: ",BYTERANGE=\""), let b = t.range(of: "\"", range: a.upperBound..<t.endIndex),
                   let v = Self.byteRange(t[a.upperBound..<b.lowerBound]) {
                    own = v
                    t.removeSubrange(a.lowerBound..<b.upperBound)
                }
                guard let a = t.range(of: "URI=\""), let b = t.range(of: "\"", range: a.upperBound..<t.endIndex) else { out.append(line); continue }
                let ext = t.hasPrefix("#EXT-X-KEY") ? "key" : t.hasPrefix("#EXT-X-MAP") ? "mp4" : "m3u8"
                out.append(String(t[..<a.upperBound]) + via(String(t[a.upperBound..<b.lowerBound]), own, ext) + String(t[b.lowerBound...]))
            } else {
                out.append(via(t, range, list ? "m3u8" : "ts"))
                range = nil
                list = false
            }
        }
        return out.joined(separator: "\n")
    }
}
