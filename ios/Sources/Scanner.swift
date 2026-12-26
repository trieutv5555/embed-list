import AVFoundation
import UIKit

/// Khung quét mã QR toàn màn hình. Mở tới khi giao diện bảo đóng, vì nguồn nhiều thì chia thành vài mã.
final class Scanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate, UIAdaptivePresentationControllerDelegate {
    var found: (String) -> Void = { _ in }
    /// Người dùng tự đóng.
    var closed: () -> Void = {}

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "scanner")
    private let label = UILabel()
    private var preview: AVCaptureVideoPreviewLayer?
    private var last = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        presentationController?.delegate = self
        if let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) {
            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            if session.canAddOutput(output) {
                session.addOutput(output)
                output.setMetadataObjectsDelegate(self, queue: .main)
                if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            }
        }
        let p = AVCaptureVideoPreviewLayer(session: session)
        p.videoGravity = .resizeAspectFill
        view.layer.addSublayer(p)
        preview = p

        label.text = "Đưa mã QR vào khung hình"
        label.textColor = .white
        label.textAlignment = .center
        label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: .headline)
        label.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        let close = UIButton(type: .system)
        close.setTitle("Đóng", for: .normal)
        close.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        close.tintColor = .white
        close.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        close.layer.cornerRadius = 10
        close.addAction(UIAction { [weak self] _ in self?.dismiss(animated: true) { self?.closed() } }, for: .touchUpInside)
        for v in [label, close] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: g.topAnchor), label.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor), label.heightAnchor.constraint(greaterThanOrEqualToConstant: 64),
            close.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -24), close.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            close.widthAnchor.constraint(equalToConstant: 140), close.heightAnchor.constraint(equalToConstant: 48),
        ])
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
        guard let c = preview?.connection, c.isVideoOrientationSupported, let o = view.window?.windowScene?.interfaceOrientation,
              let v = AVCaptureVideoOrientation(rawValue: o.rawValue) else { return }
        c.videoOrientation = v
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        queue.async { [session] in session.startRunning() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        queue.async { [session] in session.stopRunning() }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { closed() }

    func note(_ text: String) { label.text = text }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let s = objects.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first, s != last else { return }
        last = s
        found(s)
    }
}
