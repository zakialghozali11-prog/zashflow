import UIKit
import WebKit

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class ViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private let prefs = UserDefaults.standard
    private let keyTheme = "zf_app_theme"
    private let keyUser = "zf_app_user"
    private let keyAutoPrompted = "zf_notif_auto_prompted"

    private var webView: WKWebView!
    private var currentTheme: String = "light"
    private var currentUser: String = "zaki"
    private var pageLoaded = false
    private var didAutoPrompt = false
    private var pendingNavigateView: String?
    private var pendingNavigateUser: String?

    private var edition: String {
        let ed = (Bundle.main.object(forInfoDictionaryKey: "ZFEdition") as? String) ?? "zaki"
        return ed == "niza" ? "niza" : "zaki"
    }

    private var startPage: String {
        return (Bundle.main.object(forInfoDictionaryKey: "ZFStartPage") as? String) ?? (edition == "niza" ? "niza.html" : "index.html")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return currentTheme == "dark" ? .lightContent : .darkContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        currentTheme = prefs.string(forKey: keyTheme) ?? "light"
        currentUser = prefs.string(forKey: keyUser) ?? edition

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.setURLSchemeHandler(LocalAssetSchemeHandler(), forURLScheme: LocalAssetSchemeHandler.scheme)

        let controller = WKUserContentController()
        let initialPerm = IosReminderManager.shared.cachedPermissionState()
        let bridgeScript = WKUserScript(
            source: makeNativeBridgeScript(initialPerm: initialPerm, edition: edition),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        controller.addUserScript(bridgeScript)
        controller.add(WeakScriptMessageHandler(target: self), name: "zashflow")
        config.userContentController = controller

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = true
        webView.allowsBackForwardNavigationGestures = false

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        applyNativeTheme(theme: currentTheme, userId: currentUser)

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )

        if let url = URL(string: "\(LocalAssetSchemeHandler.scheme)://app/\(startPage)") {
            webView.load(URLRequest(url: url))
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !didAutoPrompt else { return }
        didAutoPrompt = true
        syncPermissionStatusAndAutoPrompt()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "zashflow")
    }

    @objc private func handleAppDidBecomeActive() {
        IosReminderManager.shared.refreshPermissionState { [weak self] state in
            self?.pushPermissionToJs(state)
            if state == "granted" {
                IosReminderManager.shared.rescheduleFromPrefs()
            }
        }
    }

    private func syncPermissionStatusAndAutoPrompt() {
        IosReminderManager.shared.refreshPermissionState { [weak self] state in
            guard let self = self else { return }
            self.pushPermissionToJs(state)
            if state == "default" && !self.prefs.bool(forKey: self.keyAutoPrompted) {
                self.prefs.set(true, forKey: self.keyAutoPrompted)
                IosReminderManager.shared.requestPermission { [weak self] newState in
                    self?.pushPermissionToJs(newState)
                }
            } else if state == "granted" {
                IosReminderManager.shared.rescheduleFromPrefs()
            }
        }
    }

    func navigateTo(view viewName: String, user userId: String) {
        let targetView = viewName.isEmpty ? "schedule" : viewName
        let targetUser = userId.isEmpty ? currentUser : userId
        if !pageLoaded {
            pendingNavigateView = targetView
            pendingNavigateUser = targetUser
            return
        }
        let js = "if (typeof window.__zashflowNavigate === 'function') { window.__zashflowNavigate(\(jsQuote(targetView)), \(jsQuote(targetUser))); }"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "zashflow",
              let dict = message.body as? [String: Any],
              let action = dict["action"] as? String else {
            return
        }

        switch action {
        case "requestNotificationPermission":
            IosReminderManager.shared.requestPermission { [weak self] state in
                guard let self = self else { return }
                self.pushPermissionToJs(state)
                if state == "denied", let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
            }

        case "showNotification":
            let title = (dict["title"] as? String) ?? ""
            let body = (dict["body"] as? String) ?? ""
            let tag = (dict["tag"] as? String) ?? "zashflow-sched"
            let silent = (dict["silent"] as? Bool) ?? false
            let userId = (dict["userId"] as? String) ?? currentUser
            IosReminderManager.shared.showImmediateNotification(
                title: title,
                body: body,
                tag: tag,
                silent: silent,
                userId: userId
            )

        case "syncSchedule":
            if let jsonStr = dict["json"] as? String {
                IosReminderManager.shared.saveAndSchedule(jsonStr: jsonStr)
            }

        case "setTheme":
            let theme = (dict["theme"] as? String) ?? "light"
            let userId = (dict["userId"] as? String) ?? edition
            applyNativeTheme(theme: theme, userId: userId)

        case "saveBackupFile":
            let filename = (dict["filename"] as? String) ?? "zashflow-backup.json"
            let jsonStr = (dict["json"] as? String) ?? "{}"
            exportBackupFile(filename: filename, jsonStr: jsonStr)

        default:
            break
        }
    }

    // MARK: - WKNavigationDelegate
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        IosReminderManager.shared.refreshPermissionState { [weak self] state in
            self?.pushPermissionToJs(state)
        }
        if let v = pendingNavigateView {
            let u = pendingNavigateUser ?? currentUser
            pendingNavigateView = nil
            pendingNavigateUser = nil
            navigateTo(view: v, user: u)
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = (url.scheme ?? "").lowercased()
        if scheme == LocalAssetSchemeHandler.scheme || scheme == "about" || scheme == "blob" || scheme == "data" {
            decisionHandler(.allow)
            return
        }
        if navigationAction.navigationType == .linkActivated && (scheme == "http" || scheme == "https" || scheme == "mailto") {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: - WKUIDelegate (Native alert & confirm dialogs)
    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: "ZashFlow", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: "ZashFlow", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Batal", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    // MARK: - Helpers
    private func applyNativeTheme(theme: String, userId: String) {
        let cleanTheme = theme == "dark" ? "dark" : "light"
        let cleanUser = userId == "niza" ? "niza" : "zaki"
        currentTheme = cleanTheme
        currentUser = cleanUser
        prefs.set(cleanTheme, forKey: keyTheme)
        prefs.set(cleanUser, forKey: keyUser)

        overrideUserInterfaceStyle = cleanTheme == "dark" ? .dark : .light
        let bg = backgroundColor(theme: cleanTheme, user: cleanUser)
        view.backgroundColor = bg
        webView.backgroundColor = bg
        webView.scrollView.backgroundColor = bg
        webView.underPageBackgroundColor = bg
        setNeedsStatusBarAppearanceUpdate()
    }

    private func backgroundColor(theme: String, user: String) -> UIColor {
        if theme == "dark" {
            return user == "niza"
                ? UIColor(red: 24/255, green: 4/255, blue: 18/255, alpha: 1)
                : UIColor(red: 6/255, green: 17/255, blue: 33/255, alpha: 1)
        }
        return user == "niza"
            ? UIColor(red: 255/255, green: 227/255, blue: 240/255, alpha: 1)
            : UIColor(red: 238/255, green: 246/255, blue: 255/255, alpha: 1)
    }

    private func pushPermissionToJs(_ state: String) {
        guard pageLoaded else { return }
        let js = "if (typeof window.__zfSetNativePerm === 'function') { window.__zfSetNativePerm(\(jsQuote(state))); }"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func exportBackupFile(filename: String, jsonStr: String) {
        let safeName = filename
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: "\\", with: "-")
        let finalName = safeName.isEmpty ? "zashflow-backup.json" : safeName
        let tmpURL = FileManager.default.temporaryDirectory.appendingPathComponent(finalName)
        do {
            try Data(jsonStr.utf8).write(to: tmpURL, options: .atomic)
            let sheet = UIActivityViewController(activityItems: [tmpURL], applicationActivities: nil)
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = view
                pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
                pop.permittedArrowDirections = []
            }
            present(sheet, animated: true)
        } catch {
            // Ignore write errors gracefully
        }
    }

    private func jsQuote(_ value: String) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: [value]),
           let arr = String(data: data, encoding: .utf8),
           arr.count >= 2 {
            return String(arr.dropFirst().dropLast())
        }
        return "\"\""
    }

    private func makeNativeBridgeScript(initialPerm: String, edition: String) -> String {
        let qPerm = jsQuote(initialPerm)
        let qEd = jsQuote(edition)
        return """
        (function() {
          window.__zfNativePerm = \(qPerm);
          window.__zfSetNativePerm = function(p) {
            window.__zfNativePerm = String(p || 'default');
            if (typeof window.__onZashFlowNativePerm === 'function') {
              try { window.__onZashFlowNativePerm(window.__zfNativePerm); } catch (e) {}
            }
          };
          function post(action, payload) {
            try {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.zashflow) {
                var msg = Object.assign({ action: action }, payload || {});
                window.webkit.messageHandlers.zashflow.postMessage(msg);
                return true;
              }
            } catch (e) {}
            return false;
          }
          window.ZashFlowNative = {
            isNative: function() { return true; },
            getPlatform: function() { return 'ios'; },
            getFlavor: function() { return \(qEd); },
            getNotificationPermission: function() { return window.__zfNativePerm || 'default'; },
            requestNotificationPermission: function() { post('requestNotificationPermission'); },
            showNotification: function(title, body, tag, silent, userId) {
              if (window.__zfNativePerm !== 'granted') return false;
              return post('showNotification', {
                title: String(title || ''),
                body: String(body || ''),
                tag: String(tag || 'zashflow-sched'),
                silent: !!silent,
                userId: String(userId || \(qEd))
              });
            },
            syncSchedule: function(jsonStr) {
              post('syncSchedule', { json: String(jsonStr || '') });
            },
            setTheme: function(theme, userId) {
              post('setTheme', { theme: String(theme || 'light'), userId: String(userId || \(qEd)) });
            },
            saveBackupFile: function(filename, jsonStr) {
              return post('saveBackupFile', {
                filename: String(filename || 'zashflow-backup.json'),
                json: String(jsonStr || '')
              });
            }
          };
        })();
        """
    }
}
