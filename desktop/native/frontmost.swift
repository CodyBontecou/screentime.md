// Reports the app in front to the Electron main process as JSON lines on stdout.
// Works inside the App Sandbox: NSWorkspace activation notifications need no permission.
// Also reports whether any app is keeping the display awake (video, calls), so idle time
// can still count while media plays, and every app that is open (in the Dock), focused or not,
// for running time. Exits when stdin closes (the parent quit).
import AppKit
import IOKit.pwr_mgt

setvbuf(stdout, nil, _IOLBF, 0)

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object),
    let line = String(data: data, encoding: .utf8)
  else { return }
  print(line)
}

func now() -> Double { Date().timeIntervalSince1970 * 1000 }

// `frontmost --download <path>...`: ask iCloud Drive to download files that "Optimize Mac
// Storage" left in the cloud (dataless files or `.name.icloud` placeholders), report each as a
// JSON line and exit. Runs as a short-lived child while the app holds the folder's access.
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--download" {
  for path in CommandLine.arguments.dropFirst(2) {
    let url = URL(fileURLWithPath: path)
    let values = try? url.resourceValues(forKeys: [
      .isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey,
    ])
    do {
      try FileManager.default.startDownloadingUbiquitousItem(at: url)
      emit([
        "kind": "download", "path": path, "ok": true,
        "ubiquitous": values?.isUbiquitousItem ?? false,
        "status": values?.ubiquitousItemDownloadingStatus?.rawValue ?? "unknown",
      ])
    } catch {
      emit(["kind": "download", "path": path, "ok": false, "error": error.localizedDescription])
    }
  }
  exit(0)
}

// `frontmost --icons <bundle id>...`: report each installed app's icon as a 64×64 PNG (base64),
// or no `png` when no app on this Mac has that bundle ID, then exit. NSWorkspace finds apps by
// bundle ID inside the App Sandbox without any file access.
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--icons" {
  let side = 64
  for identifier in CommandLine.arguments.dropFirst(2) {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: identifier),
      let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)
    else {
      emit(["kind": "icon", "identifier": identifier])
      continue
    }
    let icon = NSWorkspace.shared.icon(forFile: url.path)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    icon.draw(in: NSRect(x: 0, y: 0, width: side, height: side))
    NSGraphicsContext.restoreGraphicsState()
    if let png = rep.representation(using: .png, properties: [:]) {
      emit(["kind": "icon", "identifier": identifier, "png": png.base64EncodedString()])
    } else {
      emit(["kind": "icon", "identifier": identifier])
    }
  }
  exit(0)
}

func report(_ app: NSRunningApplication?) {
  guard let app = app else { return }
  emit([
    "kind": "focus",
    "identifier": app.bundleIdentifier ?? app.executableURL?.lastPathComponent ?? "unknown",
    "name": app.localizedName ?? app.bundleIdentifier ?? "Unknown",
    "timeMs": now(),
  ])
}

// Every regular app (one with a Dock icon) that is open now. Agents and background-only
// processes are not apps anyone opened.
func reportRunning() {
  let apps = NSWorkspace.shared.runningApplications
    .filter { $0.activationPolicy == .regular && !$0.isTerminated }
    .compactMap { app -> [String: String]? in
      guard let identifier = app.bundleIdentifier ?? app.executableURL?.lastPathComponent
      else { return nil }
      return ["identifier": identifier, "name": app.localizedName ?? identifier]
    }
  emit(["kind": "running", "apps": apps, "timeMs": now()])
}

func displaySleepPrevented() -> Bool {
  var status: Unmanaged<CFDictionary>?
  guard IOPMCopyAssertionsStatus(&status) == kIOReturnSuccess,
    let dict = status?.takeRetainedValue() as? [String: Int]
  else { return false }
  return (dict[kIOPMAssertPreventUserIdleDisplaySleep as String] ?? 0) > 0
}

let center = NSWorkspace.shared.notificationCenter
center.addObserver(
  forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { note in
  report(note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
}
center.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: .main) {
  _ in emit(["kind": "pause", "reason": "display-sleep", "timeMs": now()])
}
center.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) {
  _ in emit(["kind": "resume", "reason": "display-wake", "timeMs": now()])
}

for name in [
  NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification,
  NSWorkspace.didWakeNotification,
] {
  center.addObserver(forName: name, object: nil, queue: .main) { _ in reportRunning() }
}

report(NSWorkspace.shared.frontmostApplication)
reportRunning()

var lastMedia: Bool? = nil
Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in
  let media = displaySleepPrevented()
  if media != lastMedia {
    lastMedia = media
    emit(["kind": "media", "active": media, "timeMs": now()])
  }
}.fire()

// Exit when the parent closes our stdin.
FileHandle.standardInput.readabilityHandler = { handle in
  if handle.availableData.isEmpty { exit(0) }
}

RunLoop.main.run()
