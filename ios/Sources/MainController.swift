import AVFoundation
import UIKit
import UniformTypeIdentifiers
import WebKit

final class MainController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, UIDocumentPickerDelegate {
    private var ui: WKWebView!
    private var player: PlayerBox!
    private var embed: EmbedBox!
    private var picked: CheckedContinuation<String?, Never>?
    private var scanner: Scanner?

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.078, green: 0.09, blue: 0.102, alpha: 1)

        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = safariSuffix
        config.setURLSchemeHandler(LocalFiles(), forURLScheme: "app")
        for file in ["core.js", "ios.js"] {
            config.userContentController.addUserScript(WKUserScript(source: LocalFiles.text(file), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "native")

        ui = WKWebView(frame: view.bounds, configuration: config)
        ui.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        ui.isOpaque = false
        ui.backgroundColor = view.backgroundColor
        ui.scrollView.contentInsetAdjustmentBehavior = .never
        ui.scrollView.isScrollEnabled = false
        ui.navigationDelegate = self
        view.addSubview(ui)

        player = PlayerBox(host: self)
        embed = EmbedBox(host: self, above: ui)
        ui.load(URLRequest(url: URL(string: "app://ui/index.html")!))
    }

    /// Gửi sự kiện sang giao diện.
    func emit(_ name: String, _ payload: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: payload), let json = String(data: d, encoding: .utf8) else { return }
        ui.evaluateJavaScript("window.__native(\"\(name)\",\(json))", completionHandler: nil)
    }

    #if DEBUG
    /// Kịch bản của tests/smoke, chỉ có trong bản chạy thử.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let js = ProcessInfo.processInfo.environment["SMOKE_JS"] else { return }
        webView.evaluateJavaScript(js, completionHandler: nil)
    }
    #endif

    // iOS có thể tắt tiến trình giao diện khi thiếu bộ nhớ.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        player.close()
        embed.close()
        webView.reload()
    }

    // MARK: Lệnh từ giao diện

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let s = message.body as? String,
              let o = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any],
              let cmd = o["cmd"] as? String
        else { return (nil, "Lệnh không hợp lệ") }
        do {
            let r = try await run(cmd, Args(raw: o["args"] as? [String: Any] ?? [:]))
            return (r ?? NSNull(), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }

    private var libraryFile: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.appendingPathComponent("library.json")
    }

    private func run(_ cmd: String, _ a: Args) async throws -> Any? {
        switch cmd {
        case "load":
            return try? String(contentsOf: libraryFile, encoding: .utf8)
        case "save":
            try a.string("text").write(to: libraryFile, atomically: true, encoding: .utf8)
        case "http":
            let (data, res) = try await Net.get(a, accept: a.string("accept"))
            if data.count > 20 << 20 { throw AppError("Nội dung trả về quá lớn") }
            return ["status": res.statusCode, "text": String(decoding: data, as: UTF8.self)] as [String: Any]
        case "peek":
            return try await Net.peek(a)
        case "poster":
            return try await Poster.load(a)
        case "pick":
            return await pickFile()
        case "share":
            return try share(a)
        case "app_info":
            // iPhone chỉ cài được qua Sideloadly hoặc AltStore, nên không có tự cập nhật.
            return ["version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "", "kind": "", "note": "iPhone cập nhật bằng Sideloadly hoặc AltStore."]
        case "scan_open":
            try await openScanner()
        case "scan_note":
            scanner?.note(a.string("text"))
        case "scan_close":
            scanner?.dismiss(animated: true)
            scanner = nil
        case "embed_open":
            try await embed.open(a)
        case "embed_place":
            embed.place(a.rect("bounds"))
        case "embed_close":
            embed.close()
        case "player_open":
            try await player.open(a)
        case "player_place":
            player.place(a.rect("bounds"))
        case "player_close":
            player.close()
        case "player_toggle":
            player.toggle()
        case "player_seek":
            player.seek(a.double("t"), absolute: a.bool("absolute"))
        case "player_quality":
            player.quality(height: a.double("h"), rate: a.double("rate"))
        case "player_subs":
            player.setCues(a.raw["cues"] as? [[Any]] ?? [])
        default:
            throw AppError("Không có lệnh \(cmd)")
        }
        return nil
    }

    // MARK: Quét mã QR

    private func openScanner() async throws {
        guard scanner == nil else { return }
        guard AVCaptureDevice.default(for: .video) != nil else { throw AppError("Máy này không có camera. Bấm Chọn ảnh để đọc mã từ ảnh.") }
        guard await AVCaptureDevice.requestAccess(for: .video) else { throw AppError("Chưa được phép dùng camera. Mở Cài đặt của iPhone, chọn Embed List rồi bật Camera, hoặc bấm Chọn ảnh.") }
        let s = Scanner()
        s.found = { [weak self] in self?.emit("scan", ["text": $0]) }
        s.closed = { [weak self] in
            self?.scanner = nil
            self?.emit("scan", ["closed": true])
        }
        scanner = s
        present(s, animated: true)
    }

    // MARK: Nhập và xuất file

    private func pickFile() async -> String? {
        picked?.resume(returning: nil)
        return await withCheckedContinuation { c in
            picked = c
            let p = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
            p.delegate = self
            present(p, animated: true)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let data = urls.first.flatMap { try? Data(contentsOf: $0) }
        picked?.resume(returning: data.map { String(decoding: $0, as: UTF8.self) })
        picked = nil
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picked?.resume(returning: nil)
        picked = nil
    }

    private func share(_ a: Args) throws -> Bool {
        let f = FileManager.default.temporaryDirectory.appendingPathComponent("embed-list.m3u")
        try a.string("text").write(to: f, atomically: true, encoding: .utf8)
        let v = UIActivityViewController(activityItems: [f], applicationActivities: nil)
        v.popoverPresentationController?.sourceView = view
        v.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.safeAreaInsets.top + 80, width: 1, height: 1)
        present(v, animated: true)
        return false
    }
}
