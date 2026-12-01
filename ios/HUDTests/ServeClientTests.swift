import Foundation
import Testing

@testable import HUD

// One stand-in server is shared by every test, so they take turns.
@Suite("ServeClient", .serialized)
struct ServeClientTests {
	@Suite("hear()")
	struct Hear {
		let client = makeClient()

		@Test("returns what the agent said")
		func returnsWhatTheAgentSaid() async throws {
			StandInServer.answer(with: [
				.message(server: "a", number: 1, text: "build is green")
			])

			#expect(try await client.hear() == "build is green")
		}

		@Test("keeps waiting through empty holds until the agent speaks")
		func keepsWaitingThroughEmptyHolds() async throws {
			StandInServer.answer(with: [
				.status(204),
				.status(204),
				.message(server: "a", number: 1, text: "finally"),
			])

			#expect(try await client.hear() == "finally")
			#expect(StandInServer.asked.count == 3)
		}

		@Test("asks from the start before it has heard anything")
		func asksFromTheStart() async throws {
			StandInServer.answer(with: [
				.message(server: "a", number: 1, text: "one")
			])
			_ = try await client.hear()

			let first = try #require(StandInServer.asked.first)
			#expect(first.query("server") == nil)
			#expect(first.query("after") == "0")
		}

		@Test("asks for what comes after the last message it heard")
		func asksAfterTheLastMessage() async throws {
			StandInServer.answer(with: [
				.message(server: "a", number: 1, text: "one"),
				.message(server: "a", number: 2, text: "two"),
			])
			_ = try await client.hear()
			_ = try await client.hear()

			let second = StandInServer.asked[1]
			#expect(second.query("server") == "a")
			#expect(second.query("after") == "1")
		}

		@Test("ends when its task is cancelled")
		func endsWhenCancelled() async {
			StandInServer.answer(with: [.status(204)])
			let hearing = Task { try await client.hear() }
			hearing.cancel()

			await #expect(throws: CancellationError.self) {
				try await hearing.value
			}
		}

		@Suite("when an answer is lost on the way")
		struct WhenAnAnswerIsLost {
			let client = makeClient()

			@Test("asks for the same message again")
			func asksAgain() async throws {
				StandInServer.answer(with: [
					.message(server: "a", number: 1, text: "one"),
					.dropConnection,
					.message(server: "a", number: 2, text: "two"),
				])
				_ = try await client.hear()

				#expect(try await client.hear() == "two")
				let asked = StandInServer.asked
				#expect(asked[1].url == asked[2].url)
			}

			@Test("reports retrying, then connected")
			func reportsRetrying() async throws {
				StandInServer.answer(with: [
					.dropConnection,
					.message(server: "a", number: 1, text: "one"),
				])
				_ = try await client.hear()

				var reported: [ServeClient.Connection] = []
				for await connection in client.connections.prefix(2) {
					reported.append(connection)
				}
				guard case .retrying(let error) = reported.first else {
					Issue.record("Reported \(reported), not retrying first")
					return
				}
				#expect(error.code == .networkConnectionLost)
				#expect(reported.last == .connected)
			}
		}

		@Suite("when hud serve restarts")
		struct WhenHudServeRestarts {
			let client = makeClient()

			@Test("hears the new server's first message though its cursor is ahead")
			func hearsTheNewServer() async throws {
				StandInServer.answer(with: [
					.message(server: "old", number: 5, text: "before"),
					.dropConnection,
					.message(server: "new", number: 1, text: "after"),
				])
				_ = try await client.hear()

				#expect(try await client.hear() == "after")
			}

			@Test("asks the new server for what comes after its first message")
			func takesTheNewCursor() async throws {
				StandInServer.answer(with: [
					.message(server: "old", number: 5, text: "before"),
					.message(server: "new", number: 1, text: "after"),
					.message(server: "new", number: 2, text: "next"),
				])
				_ = try await client.hear()
				_ = try await client.hear()
				_ = try await client.hear()

				let third = StandInServer.asked[2]
				#expect(third.query("server") == "new")
				#expect(third.query("after") == "1")
			}
		}

		@Suite("when hud serve sends something that isn't a message")
		struct WhenTheMessageIsUnreadable {
			let client = makeClient()

			@Test("fails as unreadable")
			func failsAsUnreadable() async {
				StandInServer.answer(with: [.status(200)])

				await #expect(throws: ServeClient.Failure.unreadableMessage) {
					try await client.hear()
				}
			}
		}
	}

	@Suite("reply()")
	struct Reply {
		let client = makeClient()

		@Test("sends what The Operator said")
		func sendsTheMessage() async throws {
			StandInServer.answer(with: [.status(204)])
			try await client.reply("run the tests")

			let sent = try #require(StandInServer.asked.first)
			#expect(sent.httpMethod == "POST")
			#expect(sent.bodyText == "run the tests")
		}

		@Test("gives each new message a new id")
		func givesEachMessageANewId() async throws {
			StandInServer.answer(with: [.status(204)])
			try await client.reply("one")
			try await client.reply("two")

			let ids = StandInServer.asked.map { $0.query("id") }
			#expect(ids[0] != nil)
			#expect(ids[0] != ids[1])
		}

		@Suite("when its answer is lost on the way")
		struct WhenItsAnswerIsLost {
			let client = makeClient()

			@Test("sends it again with the same id")
			func sendsAgainWithTheSameId() async throws {
				StandInServer.answer(with: [.dropConnection, .status(204)])
				try await client.reply("answer is lost")

				let ids = StandInServer.asked.map { $0.query("id") }
				#expect(ids.count == 2)
				#expect(ids[0] == ids[1])
			}
		}
	}

	@Suite("every request")
	struct EveryRequest {
		let client = makeClient()

		@Test("carries the client header and the pairing token")
		func carriesTheHeaders() async throws {
			StandInServer.answer(with: [.status(204)])
			try await client.reply("hello")

			let sent = try #require(StandInServer.asked.first)
			#expect(sent.value(forHTTPHeaderField: "x-hud-client") != nil)
			#expect(
				sent.value(forHTTPHeaderField: "Authorization")
					== "Bearer pairing-token"
			)
		}
	}

	@Suite("with the wrong pairing token")
	struct WithTheWrongToken {
		let client = makeClient()

		@Test("fails hearing after one request")
		func failsHearing() async {
			StandInServer.answer(with: [.status(401)])

			await #expect(throws: ServeClient.Failure.wrongToken) {
				try await client.hear()
			}
			#expect(StandInServer.asked.count == 1)
		}

		@Test("fails replying after one request")
		func failsReplying() async {
			StandInServer.answer(with: [.status(401)])

			await #expect(throws: ServeClient.Failure.wrongToken) {
				try await client.reply("hello")
			}
			#expect(StandInServer.asked.count == 1)
		}
	}

	@Suite("when hud serve answers with a status the app doesn't expect")
	struct WhenTheStatusIsUnexpected {
		let client = makeClient()

		@Test("fails with that status after one request")
		func failsWithTheStatus() async {
			StandInServer.answer(with: [.status(400)])

			await #expect(throws: ServeClient.Failure.unexpectedAnswer(status: 400)) {
				try await client.hear()
			}
			#expect(StandInServer.asked.count == 1)
		}
	}
}

private func makeClient() -> ServeClient {
	ServeClient(
		address: URL(string: "http://stand-in:4837")!,
		token: "pairing-token",
		configuration: StandInServer.configuration()
	)
}
