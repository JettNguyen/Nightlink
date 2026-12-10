import UIKit
import UserNotifications
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // Set the window background as early as possible so iOS 26 Liquid Glass
        // cannot composite its tint over the app before the WKWebView loads.
        let appBg = UIColor(red: 13.0/255.0, green: 13.0/255.0, blue: 17.0/255.0, alpha: 1.0)
        window?.backgroundColor = appBg
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        // Every push sets the badge to 1. Opening the app is what clears it.
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(0)
        } else {
            UIApplication.shared.applicationIconBadgeNumber = 0
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let url = URLContexts.first?.url else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

}
