# CallRadar approved decisions

1. Total cost is $0. No payment information, no paid Apple Developer program.
2. Call reminders run on the free web-push system and must keep working
   even if the native test app's 7-day signing expires.
3. The native iPhone + Watch app is an optional extra, tested in parallel.
4. Native app tests: install on iPhone and Watch; locked iPhone with laptop
   off; Watch colors, candidate info, Acknowledge and Snooze; automatic
   7-day renewal; cloud-triggered alerts; custom audio; worn vs removed
   routing; reschedule/cancel updates locally scheduled notifications.
5. If native Watch install fails, test the plain-text fallback separately
   before calling it working.
6. Do not abandon the approved visual designs without discussing limits first.
7. Personal audio files and candidate data never go in this repository.
