import AppKit

let application = NSApplication.shared
let delegate = Application()
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
