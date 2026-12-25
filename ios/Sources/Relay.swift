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
    private let lock = NSLock()
    private var links: [URL] = []
    private var index: [URL: Int] = [:]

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
        String(decoding: b.prefix(64), as: UTF8.self).contains("#EXTM3U")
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
        return from + " " + (url.host ?? "").split(separator: ".").suffix(2).joined(separator: ".")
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
        guard let u = URL(string: "http://127.0.0.1:\(port)\(path(url, "m3u8"))") else { throw AppError("Không mở được trạm phát") }
        return u
    }

    func stop() { listener.cancel() }

    private func path(_ url: URL, _ ext: String) -> String {
        lock.lock()
        defer { lock.unlock() }
        let n = index[url] ?? links.count
        if n == links.count { links.append(url); index[url] = n }
        return "/\(token)/\(n).\(ext)"
    }

    private func link(_ path: String) -> URL? {
        let p = path.split(separator: "/")
        guard p.count == 2, p[0] == token, let n = p[1].split(separator: ".").first.flatMap({ Int($0) }) else { return nil }
        lock.lock()
        defer { lock.unlock() }
        return links.indices.contains(n) ? links[n] : nil
    }

    private func receive(_ c: NWConnection, _ got: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, ended, error in
            guard let self, error == nil else { return c.cancel() }
            let all = got + (data ?? Data())
            if all.range(of: Data("\r\n\r\n".utf8)) != nil {
                let text = String(decoding: all, as: UTF8.self)
                Task { await self.serve(c, text) }
            } else if ended || all.count > 16384 {
                c.cancel()
            } else {
                self.receive(c, all)
            }
        }
    }

    private func reply(_ c: NWConnection, _ status: String, _ headers: [String], _ body: Data) {
        let h = (["HTTP/1.1 " + status] + headers + ["Content-Length: \(body.count)", "Connection: close"]).joined(separator: "\r\n") + "\r\n\r\n"
        c.send(content: Data(h.utf8) + body, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
    }

    private func serve(_ c: NWConnection, _ request: String) async {
        let lines = request.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ")
        guard first.count > 1, first[0] == "GET", let url = link(String(first[1])) else { return reply(c, "404 Not Found", [], Data()) }
        guard let (data, res) = try? await URLSession.shared.data(for: Self.request(url, headers, cookies)), let http = res as? HTTPURLResponse
        else { return reply(c, "502 Bad Gateway", [], Data()) }
        guard (200..<300).contains(http.statusCode) else { return reply(c, "\(http.statusCode) Error", [], Data()) }
        if Self.isHLS([UInt8](data.prefix(64))) {
            let text = rewrite(String(decoding: data, as: UTF8.self), http.url ?? url)
            return reply(c, "200 OK", ["Content-Type: application/vnd.apple.mpegurl"], Data(text.utf8))
        }
        let skip = Self.fakeImage([UInt8](data.prefix((256 << 10) + 377))) ?? 0
        let body = Data(data.dropFirst(skip))
        let type = "Content-Type: " + (skip > 0 ? "video/mp2t" : http.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream")
        // Danh sách có #EXT-X-BYTERANGE thì trình phát xin từng khúc.
        if let r = lines.first(where: { $0.lowercased().hasPrefix("range: bytes=") })?.dropFirst(13).split(separator: "-", omittingEmptySubsequences: false),
           r.count == 2, let from = Int(r[0]), from < body.count {
            let to = min(Int(r[1]) ?? body.count - 1, body.count - 1)
            guard from <= to else { return reply(c, "416 Range Not Satisfiable", [], Data()) }
            return reply(c, "206 Partial Content", [type, "Content-Range: bytes \(from)-\(to)/\(body.count)"], body.subdata(in: from..<to + 1))
        }
        reply(c, "200 OK", [type], body)
    }

    /// Viết lại mọi link trong danh sách phát để trình phát quay lại trạm này.
    private func rewrite(_ text: String, _ base: URL) -> String {
        func via(_ s: String, _ ext: String) -> String {
            guard let u = URL(string: s, relativeTo: base)?.absoluteURL, u.scheme == "http" || u.scheme == "https" else { return s }
            return path(u, ext)
        }
        var list = false
        return text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n").map { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("#EXT-X-STREAM-INF") { list = true }
            if t.isEmpty || t.hasPrefix("#") || t.contains("#EXTM3U") {
                guard let a = t.range(of: "URI=\""), let b = t.range(of: "\"", range: a.upperBound..<t.endIndex) else { return line }
                let ext = t.hasPrefix("#EXT-X-KEY") ? "key" : t.hasPrefix("#EXT-X-MAP") ? "mp4" : "m3u8"
                return String(t[..<a.upperBound]) + via(String(t[a.upperBound..<b.lowerBound]), ext) + String(t[b.lowerBound...])
            }
            defer { list = false }
            return via(t, list ? "m3u8" : "ts")
        }.joined(separator: "\n")
    }
}
