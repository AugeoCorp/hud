import Testing

@testable import HUD

// The token lives in one Keychain item, so the tests take turns.
@Suite("PairingToken", .serialized)
struct PairingTokenTests {
	init() throws {
		try PairingToken.delete()
	}

	@Test("has no token before one is saved")
	func hasNoTokenAtFirst() throws {
		#expect(try PairingToken.load() == nil)
	}

	@Test("loads the token it saved")
	func loadsWhatItSaved() throws {
		try PairingToken.save("first-token")

		#expect(try PairingToken.load() == "first-token")
	}

	@Test("replaces a saved token")
	func replacesASavedToken() throws {
		try PairingToken.save("first-token")
		try PairingToken.save("second-token")

		#expect(try PairingToken.load() == "second-token")
	}
}
