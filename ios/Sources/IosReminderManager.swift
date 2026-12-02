import Foundation
import UserNotifications

final class IosReminderManager {
    static let shared = IosReminderManager()

    static let categoryId = "ZASHFLOW_REMINDER"
    static let actionOpenId = "OPEN_SCHEDULE"
    static let actionDismissId = "DISMISS_REMINDER"

    private let prefs = UserDefaults.standard
    private let keySchedulePayload = "zf_schedule_payload"
    private let keyPermCache = "zf_notif_perm_cache"
    private let schedPrefix = "zf-sched-"
    private let days = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
    private let wibTimeZone = TimeZone(identifier: "Asia/Jakarta") ?? TimeZone(secondsFromGMT: 7 * 3600)!
    private let timeRegex = try? NSRegularExpression(pattern: #"(\d{1,2})[:.](\d{2})"#)

    private init() {}

    func registerCategories() {
        let openAction = UNNotificationAction(
            identifier: Self.actionOpenId,
            title: "Buka Jadwal",
            options: [.foreground]
        )
        let dismissAction = UNNotificationAction(
            identifier: Self.actionDismissId,
            title: "Tutup",
            options: []
        )
        let category = UNNotificationCategory(
            identifier: Self.categoryId,
            actions: [openAction, dismissAction],
            intentIdentifiers: [],
            options: []
        )
        UNUserNotificationCenter.current().setNotificationCategories([category])
    }

    func cachedPermissionState() -> String {
        return prefs.string(forKey: keyPermCache) ?? "default"
    }

    func refreshPermissionState(completion: @escaping (String) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            let state: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                state = "granted"
            case .denied:
                state = "denied"
            case .notDetermined:
                state = "default"
            @unknown default:
                state = "default"
            }
            self?.prefs.set(state, forKey: self?.keyPermCache ?? "zf_notif_perm_cache")
            DispatchQueue.main.async {
                completion(state)
            }
        }
    }

    func requestPermission(completion: @escaping (String) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            guard let self = self else { return }
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                self.prefs.set("granted", forKey: self.keyPermCache)
                self.rescheduleFromPrefs()
                DispatchQueue.main.async { completion("granted") }
            case .denied:
                self.prefs.set("denied", forKey: self.keyPermCache)
                DispatchQueue.main.async { completion("denied") }
            case .notDetermined:
                UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    let state = granted ? "granted" : "denied"
                    self.prefs.set(state, forKey: self.keyPermCache)
                    if granted {
                        self.rescheduleFromPrefs()
                    }
                    DispatchQueue.main.async { completion(state) }
                }
            @unknown default:
                DispatchQueue.main.async { completion("default") }
            }
        }
    }

    func showImmediateNotification(
        title: String,
        body: String,
        tag: String,
        silent: Bool,
        userId: String
    ) {
        let content = UNMutableNotificationContent()
        content.title = title.isEmpty ? "Pengingat ZashFlow" : title
        content.body = body.isEmpty ? "Waktunya cek jadwal ZashFlow" : body
        content.categoryIdentifier = Self.categoryId
        content.interruptionLevel = .active
        content.sound = silent ? nil : .default
        content.userInfo = [
            "view": "schedule",
            "user": userId.isEmpty ? defaultEdition() : userId,
            "silent": silent
        ]

        let cleanId = tag.isEmpty ? "zashflow-now-\(Int(Date().timeIntervalSince1970))" : tag
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.15, repeats: false)
        let request = UNNotificationRequest(identifier: cleanId, content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    func saveAndSchedule(jsonStr: String) {
        guard !jsonStr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        prefs.set(jsonStr, forKey: keySchedulePayload)
        rescheduleFromPrefs()
    }

    func rescheduleFromPrefs() {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { [weak self] existing in
            guard let self = self else { return }
            let oldIds = existing
                .map(\.identifier)
                .filter { $0.hasPrefix(self.schedPrefix) }
            if !oldIds.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: oldIds)
            }
            self.enqueueWeeklySchedule(center: center)
        }
    }

    private func enqueueWeeklySchedule(center: UNUserNotificationCenter) {
        guard let raw = prefs.string(forKey: keySchedulePayload),
              let data = raw.data(using: .utf8),
              let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return
        }

        let enabled = (payload["enabled"] as? Bool) ?? true
        guard enabled else { return }

        let userId = ((payload["user"] as? String) ?? defaultEdition()).trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedUser = userId.isEmpty ? defaultEdition() : userId
        let userName = (payload["userName"] as? String) ?? (resolvedUser == "niza" ? "Niza" : "Zaki")
        let leadMin = max(1, min(180, (payload["leadMin"] as? Int) ?? Int((payload["leadMin"] as? Double) ?? 30)))
        let soundOn = (payload["sound"] as? Bool) ?? true
        let silent = !soundOn

        guard let schedule = payload["schedule"] as? [[Any]], schedule.count >= 7 else { return }

        var requests: [UNNotificationRequest] = []
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = wibTimeZone

        for dayIdx in 0..<7 {
            guard let dayItems = schedule[dayIdx] as? [[String: Any]] else { continue }
            for (itemIdx, item) in dayItems.enumerated() {
                let type = ((item["type"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if type == "ppa" { continue }

                let title = ((item["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let timeStr = ((item["time"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if title.isEmpty || timeStr.isEmpty { continue }
                guard let startMin = parseStartMinutes(timeStr) else { continue }

                let rawId = ((item["id"] as? String) ?? "\(dayIdx)_\(itemIdx)")
                let safeId = sanitizeId(rawId)

                // 1) Pre-reminder (startMin - leadMin, wrapping across midnight if needed)
                let rawPre = startMin - leadMin
                let preDayIdx = rawPre < 0 ? (dayIdx + 6) % 7 : dayIdx
                let preMinOfDay = rawPre < 0 ? rawPre + 1440 : rawPre
                if let preReq = makeWeeklyRequest(
                    id: "\(schedPrefix)\(resolvedUser)-\(dayIdx)-\(safeId)-pre",
                    dayIdx: preDayIdx,
                    minuteOfDay: preMinOfDay,
                    title: "Pengingat \(title) · \(leadMin) menit lagi",
                    body: "\(days[dayIdx]) · \(timeStr) · \(userName)",
                    silent: silent,
                    userId: resolvedUser,
                    calendar: gregorian
                ) {
                    requests.append(preReq)
                }

                // 2) Exact start reminder
                if let startReq = makeWeeklyRequest(
                    id: "\(schedPrefix)\(resolvedUser)-\(dayIdx)-\(safeId)-start",
                    dayIdx: dayIdx,
                    minuteOfDay: startMin,
                    title: "Waktunya \(title) Sekarang",
                    body: "Dimulai sekarang · \(days[dayIdx]) · \(timeStr) · \(userName)",
                    silent: silent,
                    userId: resolvedUser,
                    calendar: gregorian
                ) {
                    requests.append(startReq)
                }
            }
        }

        // Respect iOS 64 pending local notification quota safely
        for req in requests.prefix(60) {
            center.add(req, withCompletionHandler: nil)
        }
    }

    private func makeWeeklyRequest(
        id: String,
        dayIdx: Int,
        minuteOfDay: Int,
        title: String,
        body: String,
        silent: Bool,
        userId: String,
        calendar: Calendar
    ) -> UNNotificationRequest? {
        guard minuteOfDay >= 0 && minuteOfDay < 1440 else { return nil }
        // ZashFlow dayIdx: 0=Mon..5=Sat, 6=Sun -> Gregorian weekday: 2=Mon..7=Sat, 1=Sun
        let iosWeekday = ((dayIdx + 1) % 7) + 1
        var dc = DateComponents()
        dc.calendar = calendar
        dc.timeZone = wibTimeZone
        dc.weekday = iosWeekday
        dc.hour = minuteOfDay / 60
        dc.minute = minuteOfDay % 60
        dc.second = 0

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.categoryIdentifier = Self.categoryId
        content.interruptionLevel = .active
        content.sound = silent ? nil : .default
        content.userInfo = [
            "view": "schedule",
            "user": userId,
            "silent": silent
        ]

        let trigger = UNCalendarNotificationTrigger(dateMatching: dc, repeats: true)
        return UNNotificationRequest(identifier: id, content: content, trigger: trigger)
    }

    private func parseStartMinutes(_ timeStr: String) -> Int? {
        let cleaned = timeStr
            .replacingOccurrences(of: "WIB", with: "", options: .caseInsensitive)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let regex = timeRegex else { return nil }
        let range = NSRange(cleaned.startIndex..<cleaned.endIndex, in: cleaned)
        guard let match = regex.firstMatch(in: cleaned, options: [], range: range),
              match.numberOfRanges >= 3,
              let hRange = Range(match.range(at: 1), in: cleaned),
              let mRange = Range(match.range(at: 2), in: cleaned),
              let hour = Int(cleaned[hRange]),
              let minute = Int(cleaned[mRange]),
              (0...23).contains(hour),
              (0...59).contains(minute) else {
            return nil
        }
        return hour * 60 + minute
    }

    private func sanitizeId(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_-"))
        let scalars = raw.unicodeScalars.filter { allowed.contains($0) }
        let str = String(String.UnicodeScalarView(scalars)).prefix(28)
        return str.isEmpty ? "les" : String(str)
    }

    private func defaultEdition() -> String {
        let ed = (Bundle.main.object(forInfoDictionaryKey: "ZFEdition") as? String) ?? "zaki"
        return ed == "niza" ? "niza" : "zaki"
    }
}
