import Foundation
import Darwin

extension Desktop {
    /// Watch the containing directory. The bundler renames each complete
    /// marker over the previous file, which would orphan a watch on the file.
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

    private func readMarkers() {
        let config = profile
        liveReader.async { [weak self] in
            let ui = config.revision("ui"), core = config.revision("core")
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.stopping else { return }
                // A save followed by an immediate revert may otherwise apply
                // an intermediate stylesheet after the revert has landed.
                if ui == self.uiRevision { self.loadingAssets = nil }
                else if !ui.isEmpty, ui != self.brokenUI, self.loadingAssets != ui { self.updateUI(ui) }
                if !core.isEmpty, core != self.supervisor.revision, self.supervisor.phase != .stopped {
                    self.supervisor.restart(core)
                }
            }
        }
    }
}
