import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    private var rootViewController: ViewController?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        IosReminderManager.shared.registerCategories()

        let vc = ViewController()
        self.rootViewController = vc

        let win = UIWindow(frame: UIScreen.main.bounds)
        win.rootViewController = vc
        win.makeKeyAndVisible()
        self.window = win
        return true
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let silent = (notification.request.content.userInfo["silent"] as? Bool) ?? false
        if silent {
            completionHandler([.banner, .list])
        } else {
            completionHandler([.banner, .list, .sound])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier != IosReminderManager.actionDismissId {
            let info = response.notification.request.content.userInfo
            let viewName = (info["view"] as? String) ?? "schedule"
            let userId = (info["user"] as? String) ?? ""
            DispatchQueue.main.async { [weak self] in
                self?.rootViewController?.navigateTo(view: viewName, user: userId)
            }
        }
        completionHandler()
    }
}
