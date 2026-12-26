import Foundation
let v = CommandLine.arguments[1], u = URL(string: CommandLine.arguments[2])!
final class D: NSObject, URLSessionDataDelegate {
    var n = 0; let sem = DispatchSemaphore(value: 0)
    func urlSession(_ s: URLSession, dataTask t: URLSessionDataTask, didReceive d: Data) {
        n += d.count
        if v == "suspend1M", n >= 1 << 20 { t.suspend() }
        if v == "suspend64K", n >= 1 << 16 { t.suspend() }
        if v == "block", n >= 1 << 20 { sem.wait() }
        if v == "own", n >= 1 << 20 { t.suspend(); sem.wait() }
    }
}
let d = D(), c = URLSessionConfiguration.default; c.urlCache = nil
let s = URLSession(configuration: c, delegate: v == "bytes" ? nil : d, delegateQueue: nil)
if v == "bytes" {
    let (b, _) = try await s.bytes(from: u); var i = b.makeAsyncIterator(), k = 0
    while k < 1 << 20, try await i.next() != nil { k += 1 }
    withExtendedLifetime(i) { }
    try await Task.sleep(nanoseconds: 60_000_000_000); _ = i
} else { s.dataTask(with: u).resume(); try await Task.sleep(nanoseconds: 60_000_000_000) }
