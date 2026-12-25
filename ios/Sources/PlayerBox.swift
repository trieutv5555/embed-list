import AVKit
import UIKit
import WebKit

/// Trình phát của iOS, nói chuyện với giao diện bằng đúng các sự kiện mà mpv gửi trên Windows.
@MainActor
final class PlayerBox: NSObject {
    private struct Cue {
        let start: Double
        let end: Double
        let text: String
    }

    private unowned let host: MainController
    private let vc = AVPlayerViewController()
    private let player = AVPlayer()
    private let label = PaddedLabel()
    private var id = 0
    private var cues: [Cue] = []
    private var watchers: [NSKeyValueObservation] = []
    private var notes: [NSObjectProtocol] = []
    private var timer: Any?
    private var relay: Relay?
    private var kinds: [String: Relay.Kind] = [:]
    private var site = ""

    init(host: MainController) {
        self.host = host
        super.init()
        vc.player = player
        vc.allowsPictureInPicturePlayback = true
        vc.canStartPictureInPictureAutomaticallyFromInline = true
        vc.view.backgroundColor = .black
        vc.view.isHidden = true
        host.addChild(vc)
        host.view.addSubview(vc.view)
        vc.didMove(toParent: host)

        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .white
        label.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        label.layer.cornerRadius = 4
        label.clipsToBounds = true
        label.isHidden = true
        label.translatesAutoresizingMaskIntoConstraints = false
        if let over = vc.contentOverlayView {
            over.addSubview(label)
            NSLayoutConstraint.activate([
                label.centerXAnchor.constraint(equalTo: over.centerXAnchor),
                label.widthAnchor.constraint(lessThanOrEqualTo: over.widthAnchor, multiplier: 0.9),
                label.bottomAnchor.constraint(equalTo: over.safeAreaLayoutGuide.bottomAnchor, constant: -14),
            ])
        }
    }

    private func send(_ p: [String: Any]) {
        var p = p
        p["id"] = id
        host.emit("mpv", p)
    }

    private func property(_ name: String, _ value: Any) {
        send(["event": "property-change", "name": name, "data": value])
    }

    func open(_ a: Args) async throws {
        let url = try webURL(a.string("url"))
        close()
        id = a.int("id")
        let mine = id
        let start = a.double("start")

        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        guard mine == id else { return }
        let headers = a.raw["headers"] as? [String: String] ?? [:]
        var options: [String: Any] = ["AVURLAssetHTTPHeaderFieldsKey": headers, AVURLAssetHTTPCookiesKey: cookies]
        var link = url
        if !Relay.plainFile(url) {
            // Nhớ theo trang để các phim sau khỏi kiểm tra lại; phát lỗi thì quên đi (xem `ended`).
            site = Relay.site(url, headers)
            let kind: Relay.Kind
            if let k = kinds[site] { kind = k } else {
                kind = await Relay.inspect(url, headers, cookies)
                if kind != .other { kinds[site] = kind }
            }
            guard mine == id else { return }
            if kind == .fake {
                // Trạm tự gửi Referer, Cookie tới nguồn.
                let r = try Relay(headers, cookies)
                let local = try await r.start(url)
                guard mine == id else { return r.stop() }
                relay = r
                link = local
            } else if kind == .hls, !url.path.lowercased().contains(".m3u8") {
                if #available(iOS 17.0, *) {
                    options[AVURLAssetOverrideMIMETypeKey] = "application/vnd.apple.mpegurl"
                } else {
                    options["AVURLAssetOutOfBandMIMETypeKey"] = "application/vnd.apple.mpegurl"
                }
            }
        }
        guard mine == id else { return }
        let asset = AVURLAsset(url: link, options: options)
        let item = AVPlayerItem(asset: asset)
        item.preferredForwardBufferDuration = 0

        watchers.append(item.observe(\.status) { [weak self] item, _ in
            Task { @MainActor in self?.statusChanged(item, start) }
        })
        watchers.append(player.observe(\.timeControlStatus) { [weak self] p, _ in
            let paused = p.timeControlStatus == .paused
            Task { @MainActor in self?.property("pause", paused) }
        })
        let center = NotificationCenter.default
        notes.append(center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.ended("eof") }
        })
        notes.append(center.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.ended("error") }
        })
        timer = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 5), queue: .main) { [weak self] t in
            let s = t.seconds
            Task { @MainActor in self?.tick(s) }
        }
        try? AVAudioSession.sharedInstance().setActive(true)
        player.replaceCurrentItem(with: item)
        player.play()

        if let variants = try? await asset.load(.variants), mine == id {
            let levels = variants.compactMap { v -> [String: Any]? in
                guard let size = v.videoAttributes?.presentationSize, size.height > 0 else { return nil }
                return ["h": Double(size.height), "rate": v.peakBitRate ?? 0]
            }
            host.emit("levels", ["id": id, "levels": levels])
        }
    }

    private func statusChanged(_ item: AVPlayerItem, _ start: Double) {
        guard item === player.currentItem else { return }
        if item.status == .failed { return ended("error") }
        guard item.status == .readyToPlay else { return }
        if start > 0 { seek(start, absolute: true) }
        send(["event": "file-loaded"])
        let d = item.duration.seconds
        let vod = d.isFinite && d > 0
        property("seekable", vod)
        property("duration", vod ? d : 0)
    }

    private func ended(_ reason: String) {
        guard id != 0 else { return }
        if reason == "error" { kinds[site] = nil }
        send(["event": "end-file", "reason": reason])
    }

    private var lastSent = -1.0
    private func tick(_ t: Double) {
        guard id != 0, t.isFinite else { return }
        if abs(t - lastSent) >= 1 {
            lastSent = t
            property("time-pos", t)
        }
        let text = cues.last { $0.start <= t && t < $0.end }?.text ?? ""
        if label.text != text {
            label.text = text
            // Chữ to theo khung hình, cả khi toàn màn hình.
            label.font = .systemFont(ofSize: max(14, min(30, (vc.contentOverlayView?.bounds.height ?? 0) * 0.055)), weight: .medium)
        }
        label.isHidden = text.isEmpty
    }

    func setCues(_ raw: [[Any]]) {
        cues = raw.compactMap { c in
            guard c.count == 3, let a = c[0] as? NSNumber, let b = c[1] as? NSNumber, let s = c[2] as? String else { return nil }
            return Cue(start: a.doubleValue, end: b.doubleValue, text: s)
        }
        tick(player.currentTime().seconds)
    }

    func place(_ rect: CGRect?) {
        guard let rect, rect.width > 1, rect.height > 1 else {
            vc.view.isHidden = true
            return
        }
        vc.view.isHidden = false
        vc.view.frame = rect
        host.view.bringSubviewToFront(vc.view)
    }

    func toggle() {
        if player.timeControlStatus == .paused { player.play() } else { player.pause() }
    }

    func seek(_ t: Double, absolute: Bool) {
        let to = max(0, absolute ? t : player.currentTime().seconds + t)
        guard to.isFinite else { return }
        player.seek(to: CMTime(seconds: to, preferredTimescale: 600))
    }

    /// 0 nghĩa là để iOS tự chọn theo tốc độ mạng.
    func quality(height: Double, rate: Double) {
        guard let item = player.currentItem else { return }
        item.preferredMaximumResolution = height > 0 ? CGSize(width: height * 4, height: height) : .zero
        item.preferredPeakBitRate = rate > 0 ? rate * 1.05 : 0
    }

    func close() {
        id = 0
        site = ""
        lastSent = -1
        cues = []
        label.text = ""
        label.isHidden = true
        watchers.forEach { $0.invalidate() }
        watchers = []
        notes.forEach { NotificationCenter.default.removeObserver($0) }
        notes = []
        if let t = timer { player.removeTimeObserver(t) }
        timer = nil
        player.pause()
        player.replaceCurrentItem(with: nil)
        relay?.stop()
        relay = nil
    }
}

/// Nhãn phụ đề có lề hai bên.
final class PaddedLabel: UILabel {
    private let pad = UIEdgeInsets(top: 2, left: 8, bottom: 3, right: 8)

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: pad))
    }

    override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines n: Int) -> CGRect {
        let r = super.textRect(forBounds: bounds.inset(by: pad), limitedToNumberOfLines: n)
        return CGRect(x: r.minX - pad.left, y: r.minY - pad.top, width: r.width + pad.left + pad.right, height: r.height + pad.top + pad.bottom)
    }
}
