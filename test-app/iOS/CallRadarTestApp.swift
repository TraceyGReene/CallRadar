import SwiftUI
import UserNotifications

@main
struct CallRadarTestApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct ContentView: View {
    @State private var status = "Tap the button, then lock your iPhone."
    var body: some View {
        VStack(spacing: 20) {
            Text("CallRadar test").font(.largeTitle).bold()
            Text(status).multilineTextAlignment(.center).padding()
            Button("Send test alert in 10 seconds") { schedule() }
                .buttonStyle(.borderedProminent)
        }.padding()
    }

    func schedule() {
        let center = UNUserNotificationCenter.current()
        let ack = UNNotificationAction(identifier: "ACK", title: "Acknowledge", options: [])
        let snooze = UNNotificationAction(identifier: "SNOOZE", title: "Snooze", options: [])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: "CALL", actions: [ack, snooze],
                                   intentIdentifiers: [], options: [])
        ])
        center.requestAuthorization(options: [.alert, .sound]) { ok, _ in
            guard ok else { status = "Notifications not allowed."; return }
            let c = UNMutableNotificationContent()
            c.title = "CALL IN 5 MIN"
            c.body = "11:30 AM | Sarah Johnson | Senior Software Engineer | Senior Developer opportunity"
            c.sound = .default
            c.categoryIdentifier = "CALL"
            let t = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
            center.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: t))
            status = "Alert scheduled for 10 seconds from now."
        }
    }
}
