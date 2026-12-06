import UIKit
#if DEBUG
  import ScrawlKit
  import SwiftUI
#endif

/// ScrawlKit's entry point is the SwiftUI `.scrawl()` modifier. React Native draws into a plain
/// UIWindow, so this hosts an invisible SwiftUI view carrying the modifier in that window: the
/// modifier then attaches the three-finger trigger and touch observer to the window. Release
/// builds compile to no-ops. ScrawlKit stays inert until a setup link pairs the device.
@MainActor
public enum ScreentimeScrawl {
  #if DEBUG
    private static var hosts: [UIViewController] = []
  #endif

  public static func attach(to window: UIWindow?) {
    #if DEBUG
      guard let window, !hosts.contains(where: { $0.view.window === window }) else { return }
      let host = UIHostingController(rootView: Color.clear.frame(width: 1, height: 1).scrawl())
      host.view.backgroundColor = .clear
      host.view.isUserInteractionEnabled = false
      host.view.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
      window.addSubview(host.view)
      hosts.append(host)
    #endif
  }

  /// Handles `screentimescrawl://scrawl?…` setup and reset links. Returns false for any other URL.
  public static func handle(_ url: URL) -> Bool {
    #if DEBUG
      return Scrawl.handleSetupURL(url)
    #else
      return false
    #endif
  }
}
