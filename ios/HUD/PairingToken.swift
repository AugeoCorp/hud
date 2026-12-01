import Foundation
import Security

/// The secret `hud serve` prints for The Operator to enter once, kept in the
/// Keychain.
enum PairingToken {
	struct KeychainFailure: Error {
		let status: OSStatus
	}

	/// The saved token, or nil when none has been saved. Throws when the
	/// Keychain can't be read, which is not the same as having no token.
	static func load() throws -> String? {
		var query = itemQuery
		query[kSecReturnData as String] = true
		query[kSecMatchLimit as String] = kSecMatchLimitOne
		var item: CFTypeRef?
		let status = SecItemCopyMatching(query as CFDictionary, &item)
		if status == errSecItemNotFound {
			return nil
		}
		guard status == errSecSuccess, let data = item as? Data else {
			throw KeychainFailure(status: status)
		}
		return String(decoding: data, as: UTF8.self)
	}

	static func save(_ token: String) throws {
		let value: [String: Any] = [kSecValueData as String: Data(token.utf8)]
		var status = SecItemUpdate(
			itemQuery as CFDictionary,
			value as CFDictionary
		)
		if status == errSecItemNotFound {
			var item = itemQuery.merging(value) { _, new in new }
			item[kSecAttrAccessible as String] =
				kSecAttrAccessibleWhenUnlockedThisDeviceOnly
			status = SecItemAdd(item as CFDictionary, nil)
		}
		guard status == errSecSuccess else {
			throw KeychainFailure(status: status)
		}
	}

	static func delete() throws {
		let status = SecItemDelete(itemQuery as CFDictionary)
		guard status == errSecSuccess || status == errSecItemNotFound else {
			throw KeychainFailure(status: status)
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
