# Scrawl development captures

Development builds can include [ScrawlKit](https://github.com/kitlangton/scrawl): hold three fingers on the
app for half a second, talk through the problem, draw on it, and send. Paired with isobot, the recording
becomes a ready issue in this repo (isobot `docs/scrawl.md`). Paired with Scrawl on a Mac, it goes to your agent.

ScrawlKit is opt-in at prebuild time because it needs iOS 18 and Android API 26, above the app's minimums:

```sh
SCREENTIME_SCRAWL=1 npx expo prebuild --clean
SCREENTIME_SCRAWL=1 npx expo run:ios --device "$(myphone id)"   # or run:android
```

Without `SCREENTIME_SCRAWL=1` nothing changes: `plugins/with-scrawl.cjs` isn't applied. With it:

- **iOS**: the `ScreentimeScrawl` pod (`plugins/scrawl/ios`) links ScrawlKit through Swift Package Manager,
  pinned to the same commit as Health.md and Whereday, and `SceneDelegate` hosts ScrawlKit's `.scrawl()`
  in the React Native window. The deployment target becomes 18.0. Release builds compile it to no-ops.
- **Android**: `scrawlkit-autoinstall` is a `debugImplementation` dependency, so release builds have no
  ScrawlKit. It comes from `~/.m2`: run `./gradlew publishToMavenLocal` in `~/dev/scrawl/android` once.
  `minSdkVersion` becomes 26.
- Both add the setup-link scheme `screentimescrawl`. `src/app/+native-intent.js` keeps those links away from
  the router.

## Pairing

ScrawlKit is inert until a setup link pairs the device. The link holds a private token; don't commit it.

- isobot (recordings become issues): `node scripts/scrawl-link.mjs screentimescrawl` in isobot.
- A Mac running Scrawl: `scrawl link --scheme screentimescrawl`.

Open the link on the phone (AirDrop it or tap it in Notes), or on Android:
`adb shell am start -a android.intent.action.VIEW -d "'screentimescrawl://scrawl?url=…&token=…'"`.
`screentimescrawl://scrawl?reset=1` unpairs. Allow the microphone prompt when the first recording starts.

## Privacy

A recording contains whatever is on screen and what you say. The repo and its issues are public, so record
with sample data (`EXPO_PUBLIC_SAMPLE_DATA=1`, `client/env.js`), not your own screen time. Discard a capture on the strip instead of
sending it if it shows real data. This doesn't change where usage records go: ScrawlKit sends only the
recording you start, and only from a paired development build.
