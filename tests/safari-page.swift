// Opens a page in WebKit, the engine that Safari uses, as if in a private window. Runs the JavaScript from the given file
// in the page, and prints what it returns. Used by safari.test.mjs.
//
// Usage: safari-page <address of the page> <JavaScript file>

import AppKit
import WebKit

let address = CommandLine.arguments[1]
let script = try! String(contentsOfFile: CommandLine.arguments[2], encoding: .utf8)

func finish(_ message: String, exitCode: Int32) {
    print(message)
    exit(exitCode)
}

class PageDelegate: NSObject, WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): finish("\(value)", exitCode: 0)
            case .failure(let error): finish("\(error)", exitCode: 1)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited) // no Dock icon

let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent() // like a private window
let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 900), configuration: configuration)
// WebKit holds back audio and timers in pages without a window. This one is never shown on the screen.
let window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = webView
let delegate = PageDelegate()
webView.navigationDelegate = delegate
webView.load(URLRequest(url: URL(string: address)!))

DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
    finish("The page took more than 30 seconds", exitCode: 1)
}
app.run()
