import SwiftUI

@main
struct CallRadarTestWatchApp: App {
    var body: some Scene {
        WindowGroup { WatchView() }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255)
    }
}

struct WatchView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("CALL IN 5 MIN").font(.caption2).bold()
                        .foregroundColor(Color(hex: 0xD4AF37))
                    Spacer()
                    Text("11:25").font(.caption2)
                }
                Text("11:30 AM").font(.title2).bold()
                Text("Sarah Johnson").bold().foregroundColor(Color(hex: 0xFF4545))
                Text("Senior Software Engineer").bold().foregroundColor(Color(hex: 0x60A5FA))
                Text("Senior Developer opportunity").bold().foregroundColor(Color(hex: 0xFFD700))
                Button("ACKNOWLEDGE") {}.tint(Color(hex: 0x2563EB))
                Button("Snooze") {}
            }
        }
    }
}
