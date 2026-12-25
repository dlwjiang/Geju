import Foundation

enum Disclosure {
    // Extra defense before the user sees the exact outgoing text. An explicit
    // review remains required even if nothing matches these patterns.
    static let patterns = [
        #"(?i)\b(?:authorization|token|api[_-]?key|password|secret|cookie)\s*[:=]\s*[^\r\n]+"#,
        #"(?i)\bbearer\s+\S+"#,
        #"(?i)https?://[^/\s@]+:[^\s@]+@\S+"#,
        #"\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[a-zA-Z0-9_=-]{8,}"#,
        #"(?:[a-zA-Z0-9_+/=-]){32,}"#,
        #"/Users/[^/\s]+"#
    ]
    static func sanitize(_ text:String) -> String {
        if text.contains("PRIVATE KEY-----") { return "[removed private key]" }
        return patterns.reduce(String(text.unicodeScalars.prefix(4200))) { value,pattern in
            value.replacingOccurrences(of:pattern,with:"[redacted]",options:.regularExpression)
        }
    }
    static func message(_ data:Data) -> String? {
        guard data.count < 1_048_576, let obj = try? JSONSerialization.jsonObject(with:data) as? JSON,
              obj["status"] as? String == "completed", let output = obj["output"] as? [JSON] else { return nil }
        let response = output.filter{$0["type"] as? String == "message"}.flatMap{$0["content"] as? [JSON] ?? []}
            .filter{$0["type"] as? String == "output_text"}.compactMap{$0["text"] as? String}.joined(separator:"\n")
        return response.isEmpty ? nil : String(response.unicodeScalars.prefix(4096))
    }
}
