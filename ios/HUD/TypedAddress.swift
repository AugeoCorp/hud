import Foundation

extension URL {
	/// Accepts "100.1.2.3:3000" as well as a full URL.
	init?(typedAddress text: String) {
		let trimmed = text.trimmingCharacters(in: .whitespaces)
		guard !trimmed.isEmpty else { return nil }
		self.init(string: trimmed.contains("://") ? trimmed : "http://\(trimmed)")
	}
}
