import Foundation
import OSLog
import Security

/// The secret `hud serve` prints for The Operator to enter once, kept in the
/// Keychain.
enum PairingToken {
	private static let logger = Logger(
		subsystem: "com.augeocorp.hud",
		category: "chat"
	)

	static func load() -> String? {
		var query = itemQuery
		query[kSecReturnData as String] = true
		query[kSecMatchLimit as String] = kSecMatchLimitOne
		var item: CFTypeRef?
		guard
			SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
			let data = item as? Data
		else { return nil }
		return String(data: data, encoding: .utf8)
	}

	/// Replaces the saved token. An empty one only removes it.
	static func save(_ token: String) {
		SecItemDelete(itemQuery as CFDictionary)
		guard !token.isEmpty else { return }
		var item = itemQuery
		item[kSecValueData as String] = Data(token.utf8)
		item[kSecAttrAccessible as String] =
			kSecAttrAccessibleWhenUnlockedThisDeviceOnly
		let status = SecItemAdd(item as CFDictionary, nil)
		if status != errSecSuccess {
			logger.error("Couldn't save the pairing token: \(status)")
		}
	}

	private static var itemQuery: [String: Any] {
		[
			kSecClass as String: kSecClassGenericPassword,
			kSecAttrService as String: "com.augeocorp.hud",
			kSecAttrAccount as String: "pairingToken",
		]
	}
}
