import ImageIO
import UIKit
import WebKit

struct AppError: LocalizedError {
    let text: String
    init(_ text: String) { self.text = text }
    var errorDescription: String? { text }
}

/// Tham số JSON gửi từ giao diện.
struct Args {
    let raw: [String: Any]
    func string(_ k: String) -> String { raw[k] as? String ?? "" }
    func double(_ k: String) -> Double { (raw[k] as? NSNumber)?.doubleValue ?? 0 }
    func int(_ k: String) -> Int { (raw[k] as? NSNumber)?.intValue ?? 0 }
    func bool(_ k: String) -> Bool { (raw[k] as? NSNumber)?.boolValue ?? false }
    /// Khung tính theo point, nil khi giao diện muốn ẩn.
    func rect(_ k: String) -> CGRect? {
        guard let b = raw[k] as? [String: Any] else { return nil }
        let a = Args(raw: b)
        return CGRect(x: a.double("x"), y: a.double("y"), width: a.double("w"), height: a.double("h"))
    }
}

func webURL(_ s: String) throws -> URL {
    guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https", u.host != nil else {
        throw AppError("Link không hợp lệ")
    }
    return u
}

/// Thêm phần đuôi để User-Agent giống hệt Safari.
let safariSuffix = "Version/17.5 Mobile/15E148 Safari/604.1"

enum Net {
    static func get(_ a: Args, accept: String) async throws -> (Data, HTTPURLResponse) {
        var r = URLRequest(url: try webURL(a.string("url")), timeoutInterval: 20)
        r.setValue(accept, forHTTPHeaderField: "Accept")
        if !a.string("referer").isEmpty { r.setValue(a.string("referer"), forHTTPHeaderField: "Referer") }
        if !a.string("userAgent").isEmpty { r.setValue(a.string("userAgent"), forHTTPHeaderField: "User-Agent") }
        if !a.string("body").isEmpty {
            // Giống lệnh gọi ngầm (AJAX) của trang.
            r.httpMethod = "POST"
            r.httpBody = Data(a.string("body").utf8)
            r.setValue("application/x-www-form-urlencoded; charset=UTF-8", forHTTPHeaderField: "Content-Type")
            r.setValue("XMLHttpRequest", forHTTPHeaderField: "X-Requested-With")
            if let u = r.url, let scheme = u.scheme, let host = u.host {
                r.setValue("\(scheme)://\(host)" + (u.port.map { ":\($0)" } ?? ""), forHTTPHeaderField: "Origin")
            }
        }
        let (data, res) = try await URLSession.shared.data(for: r)
        guard let http = res as? HTTPURLResponse else { throw AppError("Máy chủ trả lời không đúng") }
        return (data, http)
    }

    /// Luồng HLS mang đuôi lạ (.vl, .txt...): AVPlayer đoán theo đuôi và kiểu nội dung nên phải báo trước.
    static func disguisedHLS(_ url: URL, _ headers: [String: String]) async -> Bool {
        let known = ["m3u8", "mpd", "mp4", "mkv", "webm", "flv", "ts", "mov", "m4v"]
        if known.contains(url.pathExtension.lowercased()) || url.path.lowercased().contains(".m3u8") { return false }
        var r = URLRequest(url: url, timeoutInterval: 8)
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        guard let (bytes, _) = try? await URLSession.shared.bytes(for: r) else { return false }
        // Chỉ đọc vài byte đầu rồi ngắt.
        defer { bytes.task.cancel() }
        var head = Data()
        do {
            for try await b in bytes {
                head.append(b)
                if head.count >= 16 { break }
            }
        } catch {}
        return String(decoding: head, as: UTF8.self).contains("#EXTM3U")
    }
}

enum Poster {
    static var folder: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("posters")
    }

    /// Ảnh nhỏ dạng RGBA mã hoá base64. iOS tự dọn thư mục Caches khi thiếu chỗ.
    static func load(_ a: Args) async throws -> String {
        let w = min(max(a.int("w"), 1), 600), h = min(max(a.int("h"), 1), 900)
        let file = folder.appendingPathComponent(hash("\(w)x\(h) " + a.string("url")))
        if let d = try? Data(contentsOf: file), d.count == w * h * 4 { return d.base64EncodedString() }
        let (data, res) = try await Net.get(a, accept: "image/*")
        guard res.statusCode == 200, let small = shrink(data, w, h) else { throw AppError("Ảnh không đọc được") }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? small.write(to: file)
        return small.base64EncodedString()
    }

    private static func hash(_ s: String) -> String {
        var h: UInt64 = 0xcbf2_9ce4_8422_2325
        for b in s.utf8 { h = (h ^ UInt64(b)) &* 0x100_0000_01b3 }
        return String(h, radix: 16)
    }

    private static func shrink(_ data: Data, _ w: Int, _ h: Int) -> Data? {
        // Giải nén thẳng ra cỡ nhỏ, không giữ ảnh gốc trong bộ nhớ.
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(w, h) * 2,
        ]
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let img = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary),
              let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let k = max(CGFloat(w) / CGFloat(img.width), CGFloat(h) / CGFloat(img.height))
        let iw = CGFloat(img.width) * k, ih = CGFloat(img.height) * k
        ctx.interpolationQuality = .high
        ctx.draw(img, in: CGRect(x: (CGFloat(w) - iw) / 2, y: (CGFloat(h) - ih) / 2, width: iw, height: ih))
        guard let p = ctx.data else { return nil }
        return Data(bytes: p, count: w * h * 4)
    }
}

/// Phục vụ giao diện từ trong app qua địa chỉ app://ui/ để IndexedDB có chỗ lưu cố định.
final class LocalFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web")

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let name = url.lastPathComponent
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css"]
        guard let type = types[url.pathExtension], let data = try? Data(contentsOf: root.appendingPathComponent(name)),
              let res = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type + "; charset=utf-8", "Content-Length": String(data.count)])
        else {
            task.didFailWithError(AppError("Thiếu file \(name)"))
            return
        }
        task.didReceive(res)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func text(_ name: String) -> String {
        let u = Bundle.main.resourceURL!.appendingPathComponent("web/" + name)
        return (try? String(contentsOf: u, encoding: .utf8)) ?? ""
    }
}
