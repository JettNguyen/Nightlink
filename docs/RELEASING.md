# Releasing Nightlink

iOS first, then [Android](#android) at the end.

Nightlink is built on this Mac and uploaded straight to App Store Connect. Nothing goes through EAS
or Xcode's cloud signing. Uploading is fine at any time; **submitting for App Review waits until
Jett says so in that session.**

## A release

1. Set the version in `ios/App/Nightlink.xcodeproj/project.pbxproj` (`ios/App/App.xcodeproj` is a
   link to it): `MARKETING_VERSION` (1.3, 1.4 and so on) and `CURRENT_PROJECT_VERSION` (back to 1
   for a new version, up by one for another upload of the same version). Commit it.
2. Check `.env`. Every `VITE_` value is baked into the bundle at build time: the Supabase URL and
   anon key, and the RevenueCat iOS key (starts with `appl_`). The build ships whatever `.env` holds
   right then. Stripe isn't in the bundle: the server picks the price for anything bought on the
   website. The OpenAI, Stripe and Supabase service role keys have no `VITE_` prefix and stay out
   of the bundle.
3. `./scripts/release-ios.sh` builds the web bundle, copies it into the iOS project, archives,
   exports, validates and uploads. About five minutes.
4. On App Store Connect: make the version, write What's New, pick the build once Apple has
   processed it (4 to 15 minutes), and submit only with Jett's ok.

## Signing

Set up October 24, 2026, alongside Tempify, which uses the same certificate.

| | |
| --- | --- |
| Certificate | Apple Distribution: Jett Nguyen, id `DP55FA2P5M`, expires October 24, 2027 |
| Its private key | Only in `~/Library/Keychains/tempify-signing.keychain-db` on this Mac |
| That keychain's password | In the login keychain, item `tempify-signing-keychain` (the script reads it) |
| Profile | `NightLink App Store`, id `QB7A998GFW`, for `dev.nightlink`, expires October 24, 2027. Remade December 9, 2026 to add Push Notifications |
| API key | The shared App Store Connect key at `../asc-api-key.p8` (App Manager) |

The project itself signs automatically, so the archive step uses the development certificate and
the team development profile, which Xcode remakes with the API key when it's out of date. The
export then signs by hand with the distribution certificate and profile above, because the API key
can't use Apple's cloud-managed certificates.

**When they expire,** make a new certificate and profile through the API (a certificate signing
request from `openssl`, then `POST /v1/certificates` with type `DISTRIBUTION`, then
`POST /v1/profiles` with type `IOS_APP_STORE`), import the certificate into the same keychain, and
install the profile in `~/Library/Developer/Xcode/UserData/Provisioning Profiles`. Do it once for
both apps; they share the certificate.

**Turning on a capability** for `dev.nightlink` (Push Notifications, say) makes every profile for it
invalid. Delete `NightLink App Store`, make it again the same way, and take the old file out of that
folder: two with one name confuse the export.

## Pushes

No push reached anyone before 1.4.2. The app had no `aps-environment` entitlement, `AppDelegate`
never passed Apple's token to the push plugin, and the server sent to Apple's test system.

- `notify` sends follows, comments and reactions. `report-alert` tells admins about new reports;
  `api/account.js` calls it after saving one. Both are in `supabase/functions`, and a change to either
  goes live with `npx -y supabase@latest functions deploy <name> --project-ref iogvbtqelbhutfqodwlp --use-api`.
- The secret `APNS_ENV` is `production`, which is what TestFlight and App Store installs need. An app
  run from Xcode gets a test token, which that can't reach.
- A phone joins its account's list (`profiles.fcm_tokens`) each time the app starts, if notifications
  are on in Settings and allowed on the phone.
- The morning reminder is made by the phone itself. The `daily-reminders` function still runs every
  hour but sends nothing, because the app no longer saves the time zone it looks for.
- On a new simulator Apple may not answer until it has been restarted once.

## Screenshots

There are two iPhone sets, both taken with the status bar set to 9:41 and full bars:

```sh
xcrun simctl status_bar <device> override --time "9:41" --dataNetwork wifi --wifiMode active \
  --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState discharging --batteryLevel 100
```

- **6.9 inch** (display type `APP_IPHONE_67` in the API), 1320 by 2868, from the iPhone 18 Pro Max
  simulator.
- **iPhone Duo** (`APP_IPHONE_DUO`), 2853 by 2007, from the open Duo simulator with
  `xcrun simctl io <device> screenshot --display=primary-1`. The app runs sideways there.

The iPad set carries over from version to version. The old 6.5 inch set was dropped in 1.3.

Screens are taken signed in as Jett's own account, so its dreams and profile can show as they are.
Anyone else's name, picture and words get blurred on the running app, through the simulator's web
inspector, rather than painted over afterward:

```css
.__blur { filter: blur(6px) !important; clip-path: inset(0 round 8px); }
.__blur-round { filter: blur(5px) !important; clip-path: inset(0 round 50%); }
```

The clip keeps each blur inside its own rounded shape. For 1.3 the classes went on the feed's other
posts (avatar, handle, title, text) and on Activity's names and avatars, and a feed post that names
a public figure was hidden. Every PNG is flattened to RGB before upload. The 1.3 sets are in
`~/Desktop/Nightlink Files/SSs/App store connect/1.3`.

Search leaves out your own dreams, so its results are always someone else's. The review account's
demo dreams (search "city") are safe to show.

## The native shell

`ios/App/App/AppShell.swift` is the window's root. On iOS 18 and later it puts the five tabs in
Apple's own tab bar and moves the one web view into whichever tab is selected; the page still does
all the navigating, through `src/plugins/nativeTabs.js`. Overlays hide the bar while they are open.

**A plugin written in this target has to be registered by hand** in
`NightlinkBridgeViewController.capacitorDidLoad`. Capacitor only registers plugins that came from
npm. Live dictation shipped in 1.3 build 1 without this and fell back to recording and uploading,
so after adding a plugin, check `Capacitor.isPluginAvailable('<name>')` on a simulator.

## iPhone Duo

The Duo's status bar runs down the side of the screen when the clock is on the side, so it
reports no top inset and a right inset of 84 points. Folded, the app gets 466 by 678 points; open
on its side, 951 by 669. There iOS draws the tab bar as a vertical glass bar on the right, and
`AppShell.swift` moves it to the middle of that edge. Open and upright (669 by 951), the clock sits
in the top right corner with an 82 point row to itself, and the bar is along the bottom.

The side insets are taken once, on `.app`; fixed bars and overlay backdrops pad themselves. Check
every posture when a layout changes. Nothing on this Mac can rotate a simulator from the command
line, so turning the Duo upright or sideways is done by hand in Xcode.

## The database

Changes to `supabase/schema.sql` don't apply themselves. Run the changed part in the Supabase SQL
editor for project `iogvbtqelbhutfqodwlp`. The `supabase` command on this Mac is an Intel build
and won't run.

**The first version after 1.3.2 waits for the profile privacy rollout** (`supabase/rollout`). It
no longer adds App Store credit packs itself; the server does, from RevenueCat's webhook, but only
once `2-profile-privacy-lock.sql` is in. Before that, a pack bought in a new build, TestFlight
included, would never be added. So don't upload that build until step 2 has run. Step 3 comes
only after 1.3.2 is gone, and its file says how to tell.

## Android

Added November 20, 2026. The Android app isn't on the Play Store: it's an APK on the repo's
GitHub releases, and every download link (the README, nightlink.dev's prompt for Android
visitors, Jett's site and profile) points at
`https://github.com/JettNguyen/Nightlink/releases/latest/download/Nightlink.apk`, so a new
release needs no link changes.

1. Set the version in the Xcode project as for iOS. `android/app/build.gradle` reads
   `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` from it, and the version code follows
   (1.4.1 (2) is 1040102; the first APK, 1.4.1, was 10401 from before builds counted). A second
   build of a version shows as "1.4.1 (2)" on the phone.
2. `./scripts/build-apk.sh` builds the web bundle, syncs it into `android/`, and builds and
   checks a signed APK. About two minutes, or five the first time while Gradle downloads.
3. Publish it, named exactly `Nightlink.apk` and marked latest:
   `gh release create android-1.4.1 /path/to/Nightlink.apk --title "Nightlink 1.4.1 for Android" --latest`
   (for a second build of a version: `android-1.4.1-2`, "Nightlink 1.4.1 (2) for Android")

### The key

| | |
| --- | --- |
| Keystore | `../nightlink-android.jks`, outside the repo, alias `nightlink`, made November 20, 2026, good for 30 years |
| Its password | In the login keychain, item `nightlink-android-keystore` (the script reads it) |
| Certificate SHA-256 | `8D:51:8F:E1:01:38:AB:B9:8B:2C:30:FC:E1:72:4B:A4:1B:96:9F:92:A1:4F:DE:04:F4:1B:E6:33:12:22:69:C6` |

**Every APK has to be signed with this key.** Android won't install an update signed with a
different one over the app people already have, so a lost key means everyone uninstalls and
starts over. Keep a backup of the file and its password somewhere other than this Mac.

### What's different on Android

- **Dictation** records and uploads to `/api/transcribe`, as on the website. Apple's live
  recognizer is iOS only. The screen is held on while recording by `keepAwake` in
  `android/app/src/main/java/dev/nightlink/NativeSpeechPlugin.java`, registered in
  `MainActivity`, since Android's web view has no screen wake lock.
- **No server pushes.** Pushes go through Apple's service, and Android's push plugin needs a
  Firebase setup this app doesn't have; calling its `register()` without one crashes the app.
  `src/utils/notificationHelpers.js` keeps Android to alerts the phone makes itself: the dream
  reminder, and alerts while the app is open.
- **Pro and credits** are bought through Stripe, as on the website, since RevenueCat is set up
  for the App Store only.
- **Sign-in** is email or Google. Google comes back through `dev.nightlink://auth/callback`,
  which the manifest registers.
- **The tab bar** is the website's, since Apple's native tabs are iOS only.

`python3 scripts/android-art.py` remakes the launcher icons and splash screens from the iOS icon.

To try a build, the `apk-check` emulator (Android 16) runs without a window:
`$ANDROID_HOME/emulator/emulator -avd apk-check -no-window -gpu swiftshader_indirect`, then
`adb install -r` the APK.
