import Foundation
import WebKit

final class LocalAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "zashflow"

    private let wwwRootURL: URL? = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true)

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "ZashFlowAsset", code: 400))
            return
        }

        var rawPath = url.path
        while rawPath.hasPrefix("/") {
            rawPath.removeFirst()
        }
        if rawPath.isEmpty {
            rawPath = (Bundle.main.object(forInfoDictionaryKey: "ZFStartPage") as? String) ?? "index.html"
        }

        // Prevent path traversal outside bundled www directory
        let cleanComponents = rawPath
            .split(separator: "/")
            .map(String.init)
            .filter { !$0.isEmpty && $0 != "." && $0 != ".." }
        let safeRelPath = cleanComponents.joined(separator: "/")

        guard let root = wwwRootURL else {
            respondNotFound(url: url, task: urlSchemeTask)
            return
        }

        let fileURL = root.appendingPathComponent(safeRelPath)
        guard FileManager.default.fileExists(atPath: fileURL.path),
              let data = try? Data(contentsOf: fileURL) else {
            respondNotFound(url: url, task: urlSchemeTask)
            return
        }

        let mime = mimeType(for: fileURL.pathExtension.lowercased())
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-cache"
        ]
        if let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } else {
            urlSchemeTask.didFailWithError(NSError(domain: "ZashFlowAsset", code: 500))
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous delivery finishes inside start(_:); nothing asynchronous to cancel.
    }

    private func respondNotFound(url: URL, task: WKURLSchemeTask) {
        let body = Data("Not Found".utf8)
        let headers = [
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Length": "\(body.count)"
        ]
        if let response = HTTPURLResponse(
            url: url,
            statusCode: 404,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            task.didReceive(response)
            task.didReceive(body)
            task.didFinish()
        } else {
            task.didFailWithError(NSError(domain: "ZashFlowAsset", code: 404))
        }
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "json", "webmanifest": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}
