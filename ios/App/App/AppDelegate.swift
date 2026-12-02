import UIKit
import Capacitor
import UserNotifications

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {

    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        NotificationCenter.default.post(
            name: .capacitorDidRegisterForRemoteNotifications,
            object: deviceToken
        )
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        NotificationCenter.default.post(
            name: .capacitorDidFailToRegisterForRemoteNotifications,
            object: error
        )
    }

    // Foreground WhatsApp-style floating banner presentation even while ZashFlow is open
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        if #available(iOS 14.0, *) {
            completionHandler([.banner, .list, .sound, .badge])
        } else {
            completionHandler([.alert, .sound, .badge])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let bridgeVC = window?.rootViewController as? CAPBridgeViewController,
           let router = bridgeVC.bridge?.notificationRouter {
            router.userNotificationCenter(center, didReceive: response, withCompletionHandler: completionHandler)
            return
        }
        completionHandler()
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }
}

class ZashFlowBridgeViewController: CAPBridgeViewController {
    private var currentTheme: String = UserDefaults.standard.string(forKey: "zf_app_theme") ?? "light"
    private var currentUser: String = UserDefaults.standard.string(forKey: "zf_app_user")
        ?? ((Bundle.main.object(forInfoDictionaryKey: "ZFEdition") as? String) ?? "zaki")

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return currentTheme == "dark" ? .lightContent : .darkContent
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(ZashFlowNativeSettingsPlugin())
        applyNativeColors(theme: currentTheme, userId: currentUser)
    }

    func applyNativeColors(theme: String, userId: String) {
        currentTheme = theme == "dark" ? "dark" : "light"
        currentUser = userId == "niza" ? "niza" : "zaki"
        UserDefaults.standard.set(currentTheme, forKey: "zf_app_theme")
        UserDefaults.standard.set(currentUser, forKey: "zf_app_user")

        overrideUserInterfaceStyle = currentTheme == "dark" ? .dark : .light
        let bg: UIColor
        if currentTheme == "dark" {
            bg = currentUser == "niza"
                ? UIColor(red: 24/255, green: 4/255, blue: 18/255, alpha: 1)
                : UIColor(red: 6/255, green: 17/255, blue: 33/255, alpha: 1)
        } else {
            bg = currentUser == "niza"
                ? UIColor(red: 255/255, green: 227/255, blue: 240/255, alpha: 1)
                : UIColor(red: 238/255, green: 246/255, blue: 255/255, alpha: 1)
        }
        view.backgroundColor = bg
        webView?.isOpaque = false
        webView?.backgroundColor = bg
        webView?.scrollView.backgroundColor = bg
        if #available(iOS 15.0, *) {
            webView?.underPageBackgroundColor = bg
        }
        setNeedsStatusBarAppearanceUpdate()
    }
}

@objc(ZashFlowNativeSettingsPlugin)
public class ZashFlowNativeSettingsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZashFlowNativeSettingsPlugin"
    public let jsName = "ZashFlowNativeSettings"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openFloatingNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openBatteryOptimizationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkNotificationReadiness", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getFlavor", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTheme", returnType: CAPPluginReturnPromise)
    ]

    @objc func openFloatingNotificationSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString),
               UIApplication.shared.canOpenURL(url) {
                UIApplication.shared.open(url, options: [:]) { success in
                    call.resolve(["opened": success, "target": "ios_app_settings"])
                }
            } else {
                call.resolve(["opened": false, "target": "ios_app_settings"])
            }
        }
    }

    @objc func openBatteryOptimizationSettings(_ call: CAPPluginCall) {
        call.resolve(["opened": false, "supported": false])
    }

    @objc func checkNotificationReadiness(_ call: CAPPluginCall) {
        let edition = ((Bundle.main.object(forInfoDictionaryKey: "ZFEdition") as? String) ?? "zaki") == "niza" ? "niza" : "zaki"
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let perm: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                perm = "granted"
            case .denied:
                perm = "denied"
            case .notDetermined:
                perm = "prompt"
            @unknown default:
                perm = "prompt"
            }

            let alertEnabled = settings.alertSetting == .enabled
            let importance = (perm == "granted" && alertEnabled) ? 5 : (perm == "granted" ? 3 : 0)
            let alertStyleStr: String
            switch settings.alertStyle {
            case .alert:
                alertStyleStr = "persistent"
            case .banner:
                alertStyleStr = "temporary"
            case .none:
                alertStyleStr = "none"
            @unknown default:
                alertStyleStr = "banner"
            }

            call.resolve([
                "permissionStatus": perm,
                "channelImportance": importance,
                "channelId": "zashflow_floating_alerts",
                "isBatteryUnrestricted": true,
                "isNotificationsEnabled": perm == "granted",
                "bannerEnabled": alertEnabled,
                "alertStyle": alertStyleStr,
                "isXiaomi": false,
                "platform": "ios",
                "flavor": edition
            ])
        }
    }

    @objc func getFlavor(_ call: CAPPluginCall) {
        let edition = ((Bundle.main.object(forInfoDictionaryKey: "ZFEdition") as? String) ?? "zaki") == "niza" ? "niza" : "zaki"
        call.resolve(["flavor": edition, "platform": "ios"])
    }

    @objc func setTheme(_ call: CAPPluginCall) {
        let theme = call.getString("theme") ?? "light"
        let userId = call.getString("userId") ?? "zaki"
        DispatchQueue.main.async { [weak self] in
            if let vc = self?.bridge?.viewController as? ZashFlowBridgeViewController {
                vc.applyNativeColors(theme: theme, userId: userId)
            }
            call.resolve(["ok": true])
        }
    }
}
