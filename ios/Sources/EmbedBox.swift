import UIKit
import WebKit

/// Mở trang embed và báo về các link mà trang tải.
@MainActor
final class EmbedBox: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private unowned let host: MainController
    private unowned let ui: UIView
    private var web: WKWebView?
    private var id = 0
    private var loaded = false
    private var hosts: Set<String> = []

    init(host: MainController, above ui: UIView) {
        self.host = host
        self.ui = ui
    }

    func open(_ a: Args) async throws {
        let url = try webURL(a.string("url"))
        close()
        id = a.int("id")
        let mine = id

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = safariSuffix
        for file in ["sniff.js", "autoplay.js"] {
            config.userContentController.addUserScript(WKUserScript(source: LocalFiles.text(file), injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        config.userContentController.add(self, name: "sniff")
        if let ads = a.raw["ads"] as? [String], !ads.isEmpty, let list = await EmbedBox.rules(ads) {
            config.userContentController.add(list)
        }
        // Trong lúc chờ, người dùng có thể đã chọn mục khác.
        guard mine == id else { return }

        let w = WKWebView(frame: a.rect("bounds") ?? host.view.bounds, configuration: config)
        w.navigationDelegate = self
        w.uiDelegate = self
        w.isOpaque = false
        w.backgroundColor = .black
        if !a.string("userAgent").isEmpty { w.customUserAgent = a.string("userAgent") }
        if a.bool("hidden") {
            // Nằm ngay dưới giao diện: vẫn được coi là đang hiển thị nên trang không bị tạm dừng.
            w.frame = host.view.bounds
            host.view.insertSubview(w, belowSubview: ui)
        } else {
            host.view.addSubview(w)
        }
        web = w
        var r = URLRequest(url: url)
        if !a.string("referer").isEmpty { r.setValue(a.string("referer"), forHTTPHeaderField: "Referer") }
        w.load(r)
    }

    func place(_ rect: CGRect?) {
        guard let w = web else { return }
        if let rect {
            w.frame = rect
            host.view.bringSubviewToFront(w)
        } else {
            host.view.insertSubview(w, belowSubview: ui)
        }
    }

    func close() {
        id = 0
        loaded = false
        hosts = []
        guard let w = web else { return }
        web = nil
        w.configuration.userContentController.removeAllScriptMessageHandlers()
        w.navigationDelegate = nil
        w.uiDelegate = nil
        w.stopLoading()
        w.loadHTMLString("", baseURL: nil)
        w.removeFromSuperview()
    }

    private static func rules(_ ads: [String]) async -> WKContentRuleList? {
        let json = ads.map { host in
            let h = host.replacingOccurrences(of: ".", with: "\\\\.")
            return "{\"trigger\":{\"url-filter\":\"^https?://([^/]*\\\\.)?\(h)[/:]\"},\"action\":{\"type\":\"block\"}}"
        }.joined(separator: ",")
        return try? await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "ads", encodedContentRuleList: "[\(json)]")
    }

    // MARK: Sự kiện

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, var p = message.body as? [String: Any] else { return }
        p["id"] = id
        host.emit("request", p)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame ?? true, let u = action.request.url else { return .allow }
        if u.absoluteString == "about:blank" { return .allow }
        // Không mở App Store hay app khác.
        guard let s = u.scheme?.lowercased(), s == "http" || s == "https" else { return .cancel }
        let h = u.host ?? ""
        // Trang đã tải xong mà còn nhảy sang tên miền khác thường là quảng cáo.
        if loaded && !hosts.contains(h) { return .cancel }
        hosts.insert(h)
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        host.emit("embed-loaded", ["id": id])
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Mã 102: điều hướng bị chính app chặn; -999: bị huỷ do mở trang khác.
        let code = (error as NSError).code
        if code == 102 || code == NSURLErrorCancelled { return }
        host.emit("embed-error", ["id": id, "message": error.localizedDescription])
    }

    /// Chặn mọi cửa sổ bật lên.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }
}
