import Foundation

// The window owns a short-lived copy of editor text while WebKit remounts.
// None of this is serialized into the layout, controller, activity log or Relay.
struct DraftRecovery {
    private(set) var values:[String:JSON] = [:]
    mutating func retain(_ active:Set<String>) {
        values = values.filter { active.contains($0.key) }
    }

    mutating func update(_ workspace:String, _ raw:JSON) -> Bool {
        guard let note = raw["note"] as? JSON, let text = note["text"] as? String,
              let encoded = try? JSONSerialization.data(withJSONObject:raw), encoded.count <= 32*1024 else { return false }
        var draft:JSON = [:]
        for part in ["note","edit"] {
            guard let field = raw[part] as? JSON, let value = field["text"] as? String else { continue }
            var kept:JSON = ["text":value]
            if let nonce = field["nonce"] as? String, !nonce.isEmpty {
                kept["nonce"] = nonce
                kept["error"] = field["error"] as? String ?? "outcome_unknown"
            }
            if part == "edit" {
                guard let key = field["key"] as? String, let revision = field["revision"] as? String else { return false }
                kept["key"] = key
                kept["revision"] = revision
                for name in ["seq","lo","level"] {
                    if let n = field[name] as? Int { kept[name] = n }
                }
            }
            draft[part] = kept
        }
        values[workspace] = text.isEmpty && draft["edit"] == nil ? nil : draft
        return true
    }

    mutating func receive(_ workspace:String, action:String, nonce:String, error:String?) {
        let part = action == "memoryNote" ? "note" : "edit"
        guard var draft = values[workspace], var item = draft[part] as? JSON,
              !nonce.isEmpty, item["nonce"] as? String == nonce else { return }
        if let error {
            item["error"] = error
            draft[part] = item
        } else if part == "note" {
            draft[part] = ["text":""]
        } else {
            draft[part] = nil
        }
        _ = update(workspace,draft)
    }
}
