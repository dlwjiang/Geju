import Foundation
import Darwin

extension Desktop {
    /// Watch the containing directory. The bundler atomically replaces a
    /// single manifest, which would orphan a watch on the file itself.
    func monitorAssets() {
        guard !stopping, let path = profile.live else { return }
        if liveSource == nil {
            let fd = open(path.path,O_EVTONLY | O_CLOEXEC | O_DIRECTORY)
            if fd >= 0 {
                let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor:fd,
                    eventMask:[.write,.delete,.rename,.revoke],queue:.main)
                source.setCancelHandler { close(fd) }
                source.setEventHandler { [weak self] in
                    guard let self, let current = self.liveSource else { return }
                    if !current.data.isDisjoint(with:[.delete,.rename,.revoke]) {
                        current.cancel()
                        self.liveSource = nil
                    }
                    self.readMarkers()
                }
                liveSource = source
                source.resume()
            }
        }
        readMarkers()
    }

    func refreshDevStatus() {
        guard !stopping, profile.dev else { return }
        readMarkers()
    }

    private func readMarkers() {
        let config = profile
        liveReader.async { [weak self] in
            let (ui,core) = config.versions()
            let status = config.devStatus()
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.stopping else { return }
                if status != self.devStatus {
                    self.devStatus = status
                    self.fullUpdate = true
                    self.schedule()
                }
                // A save followed by an immediate revert may otherwise apply
                // an intermediate stylesheet after the revert has landed.
                // A WebKit call for the in-flight revision may have executed
                // before its callback. Reapply the reverted CSS in that case.
                if !ui.isEmpty, ui != self.brokenUI, self.loadingAssets != ui,
                   ui != self.uiRevision || self.loadingAssets != nil { self.updateUI(ui) }
                self.supervisor.follow(core)
            }
        }
    }
}
