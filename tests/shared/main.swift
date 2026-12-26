import Foundation

// Chạy trên máy Mac, cùng ios/Sources/Relay.swift: tests/shared/relay.sh ios
//   relay cases <cases.json>   bộ ca chung cho phần nhận dạng
//   relay                      mở trạm cho RELAY_URL rồi chờ, để relay.test.mjs thử từ bên ngoài

struct AppError: Error {
    init(_ text: String) {}
}

func bytes(_ parts: [String]) -> [UInt8] {
    parts.flatMap { p -> [UInt8] in
        let v = p.split(separator: ":", maxSplits: 1).map(String.init)
        guard v.count == 2 else { return Array(p.utf8) }
        switch v[0] {
        case "hex": return stride(from: 0, to: v[1].count, by: 2).map { i in
            let a = v[1].index(v[1].startIndex, offsetBy: i)
            return UInt8(v[1][a..<v[1].index(a, offsetBy: 2)], radix: 16)!
        }
        case "zero": return [UInt8](repeating: 0, count: Int(v[1])!)
        case "ts": return (0..<188 * Int(v[1])!).map { $0 % 188 == 0 ? 0x47 : UInt8($0 % 63) }
        default: return Array(p.utf8)
        }
    }
}

func runCases(_ file: String) throws {
    let all = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: file))) as! [String: Any]
    var n = 0, bad = 0
    func each(_ name: String, _ test: ([Any]) -> Bool) {
        for c in all[name] as! [[Any]] {
            n += 1
            if !test(c) { bad += 1; print("HỎNG \(name) \(c)") }
        }
    }
    each("isHls") { Relay.isHLS(bytes($0[0] as! [String])) == ($0[1] as! Bool) }
    each("fakeImage") { Relay.fakeImage(bytes($0[0] as! [String])) == $0[1] as? Int }
    each("site") { Relay.site(URL(string: $0[0] as! String)!, ["Referer": $0[1] as! String]) == $0[2] as! String }
    print(bad > 0 ? "HỎNG \(bad)/\(n)" : "ok \(n)")
    if bad > 0 { exit(1) }
}

if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "cases" {
    try runCases(CommandLine.arguments[2])
    exit(0)
}
if CommandLine.arguments.count == 2, CommandLine.arguments[1] == "stop" {
    // Tắt trạm ngay giữa lúc nhiều yêu cầu đang tới: không được sập, yêu cầu phải kết thúc chứ không treo.
    let e = ProcessInfo.processInfo.environment
    for i in 0..<40 {
        let r = try Relay(["Referer": e["RELAY_REFERER"] ?? ""], [])
        let u = try await r.start(URL(string: e["RELAY_URL"]!)!)
        await withTaskGroup(of: Void.self) { g in
            for _ in 0..<8 { g.addTask { _ = try? await URLSession.shared.data(for: URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)) } }
            try? await Task.sleep(nanoseconds: UInt64(i) * 300_000)
            r.stop()
        }
    }
    print("STOP xong")
    exit(0)
}
let env = ProcessInfo.processInfo.environment
let relay = try Relay(["Referer": env["RELAY_REFERER"] ?? ""], [])
let url = try await relay.start(URL(string: env["RELAY_URL"]!)!)
print("RELAY \(url.absoluteString)")
fflush(stdout)
while true { try await Task.sleep(nanoseconds: 1_000_000_000_000) }
