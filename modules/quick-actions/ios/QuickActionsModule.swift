import ExpoModulesCore
import UIKit

private let quickActionEvent = "onQuickAction"

private final class QuickActionsBridge {
  static let shared = QuickActionsBridge()
  private var pendingId: String?
  private weak var activeModule: QuickActionsModule?

  func attach(_ module: QuickActionsModule) {
    dispatchPrecondition(condition: .onQueue(.main))
    activeModule = module
    if let pending = pendingId {
      pendingId = nil
      module.emitAction(id: pending)
    }
  }

  func detach(_ module: QuickActionsModule) {
    dispatchPrecondition(condition: .onQueue(.main))
    if activeModule === module {
      activeModule = nil
    }
  }

  func handle(shortcutItem: UIApplicationShortcutItem) {
    let deliver = {
      if let module = self.activeModule {
        module.emitAction(id: shortcutItem.type)
      } else {
        self.pendingId = shortcutItem.type
      }
    }
    if Thread.isMainThread {
      deliver()
    } else {
      DispatchQueue.main.async(execute: deliver)
    }
  }

  func consumePending() -> String? {
    let read = { () -> String? in
      let id = self.pendingId
      self.pendingId = nil
      return id
    }
    if Thread.isMainThread {
      return read()
    }
    return DispatchQueue.main.sync(execute: read)
  }
}

public final class QuickActionsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    QuickActionsBridge.shared.handle(shortcutItem: shortcutItem)
    completionHandler(true)
  }
}

struct QuickActionRecord: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var icon: String? = nil
}

public final class QuickActionsModule: Module {
  fileprivate func emitAction(id: String) {
    sendEvent(quickActionEvent, ["id": id])
  }

  public func definition() -> ModuleDefinition {
    Name("ScryveQuickActions")

    Events(quickActionEvent)

    OnStartObserving {
      DispatchQueue.main.async {
        QuickActionsBridge.shared.attach(self)
      }
    }

    OnStopObserving {
      DispatchQueue.main.async {
        QuickActionsBridge.shared.detach(self)
      }
    }

    OnDestroy {
      DispatchQueue.main.async {
        QuickActionsBridge.shared.detach(self)
      }
    }

    Function("consumeInitialAction") { () -> String? in
      QuickActionsBridge.shared.consumePending()
    }

    AsyncFunction("setItems") { (items: [QuickActionRecord]) in
      UIApplication.shared.shortcutItems = items.map { item in
        let icon = item.icon.flatMap { name -> UIApplicationShortcutIcon? in
          guard !name.isEmpty else { return nil }
          return UIApplicationShortcutIcon(systemImageName: name)
        }
        return UIApplicationShortcutItem(
          type: item.id,
          localizedTitle: item.title,
          localizedSubtitle: nil,
          icon: icon
        )
      }
    }.runOnQueue(.main)
  }
}
