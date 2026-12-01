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

		@Test("ends when cancelled while hud serve holds the request")
		func endsWhenCancelledInFlight() async {
			StandInServer.answer(with: [.hold])
			let hearing = Task { try await client.hear() }
			await StandInServer.waitUntilAsked(times: 1)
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
					.fail(.networkConnectionLost),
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
					.fail(.networkConnectionLost),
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

			@Test("ends when cancelled while waiting to retry")
			func endsWhenCancelledWaitingToRetry() async {
				let waiting = makeClient(retryDelay: .seconds(3600))
				StandInServer.answer(with: [.fail(.networkConnectionLost)])
				let hearing = Task { try await waiting.hear() }
				for await _ in waiting.connections.prefix(1) {}
				hearing.cancel()

				await #expect(throws: CancellationError.self) {
					try await hearing.value
				}
			}
		}

		@Suite("when hud serve can't be reached past a gateway")
		struct WhenAGatewayAnswers {
			let client = makeClient()

			@Test("asks again")
			func asksAgain() async throws {
				StandInServer.answer(with: [
					.status(502),
					.message(server: "a", number: 1, text: "one"),
				])

				#expect(try await client.hear() == "one")
				#expect(StandInServer.asked.count == 2)
			}
		}

		@Suite("when hud serve restarts")
		struct WhenHudServeRestarts {
			let client = makeClient()

			@Test("asks the new server with its old cursor and hears its first message")
			func asksWithTheOldCursor() async throws {
				StandInServer.answer(with: [
					.message(server: "old", number: 5, text: "before"),
					.fail(.cannotConnectToHost),
					.message(server: "new", number: 1, text: "after"),
				])
				_ = try await client.hear()

				#expect(try await client.hear() == "after")
				let askedNewServer = StandInServer.asked[2]
				#expect(askedNewServer.query("server") == "old")
				#expect(askedNewServer.query("after") == "5")
			}

			@Test("follows the new server's numbering")
			func followsTheNewNumbering() async throws {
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

		@Suite("when hud serve answers with something unexpected")
		struct WhenTheAnswerIsUnexpected {
			let client = makeClient()

			@Test("fails on a status other than 200 or 204 without asking again")
			func failsOnAnotherStatus() async {
				StandInServer.answer(with: [.status(202)])

				await #expect(throws: ServeClient.Failure.unexpectedAnswer(status: 202)) {
					try await client.hear()
				}
				#expect(StandInServer.asked.count == 1)
			}

			@Test("fails on a body that isn't a message")
			func failsOnAnUnreadableBody() async {
				StandInServer.answer(with: [.status(200)])

				await #expect(throws: ServeClient.Failure.unreadableMessage) {
					try await client.hear()
				}
			}

			@Test("fails on a message numbered below 1")
			func failsOnABadNumber() async {
				StandInServer.answer(with: [
					.message(server: "a", number: 0, text: "zero")
				])

				await #expect(throws: ServeClient.Failure.unexpectedAnswer(status: 200)) {
					try await client.hear()
				}
			}

			@Test("fails on a message with no server id")
			func failsOnAnEmptyServer() async {
				StandInServer.answer(with: [
					.message(server: "", number: 1, text: "nobody")
				])

				await #expect(throws: ServeClient.Failure.unexpectedAnswer(status: 200)) {
					try await client.hear()
				}
			}
		}

		@Suite("when the request can't be made at all")
		struct WhenTheRequestCantBeMade {
			let client = makeClient()

			@Test("fails without asking again")
			func failsWithoutRetrying() async {
				StandInServer.answer(with: [.fail(.unsupportedURL)])

				let error = await #expect(throws: URLError.self) {
					try await client.hear()
				}
				#expect(error?.code == .unsupportedURL)
				#expect(StandInServer.asked.count == 1)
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

		@Test("doesn't count a 200 as delivered")
		func refusesA200() async {
			StandInServer.answer(with: [.status(200)])

			await #expect(throws: ServeClient.Failure.unexpectedAnswer(status: 200)) {
				try await client.reply("hello")
			}
		}

		@Suite("when its answer is lost on the way")
		struct WhenItsAnswerIsLost {
			let client = makeClient()

			@Test("sends it again with the same id")
			func sendsAgainWithTheSameId() async throws {
				StandInServer.answer(with: [
					.fail(.networkConnectionLost),
					.status(204),
				])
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

		@Test("says it comes from the iOS app and carries the pairing token")
		func carriesTheHeaders() async throws {
			StandInServer.answer(with: [.status(204)])
			try await client.reply("hello")

			let sent = try #require(StandInServer.asked.first)
			#expect(sent.value(forHTTPHeaderField: "x-hud-client") == "ios")
			#expect(
				sent.value(forHTTPHeaderField: "Authorization")
					== "Bearer pairing-token"
			)
		}

		@Test("carries a changed token, still asking after what it heard")
		func carriesAChangedToken() async throws {
			StandInServer.answer(with: [
				.message(server: "a", number: 1, text: "one"),
				.message(server: "a", number: 2, text: "two"),
			])
			_ = try await client.hear()
			await client.change(token: "new-token")
			_ = try await client.hear()

			let second = StandInServer.asked[1]
			#expect(
				second.value(forHTTPHeaderField: "Authorization")
					== "Bearer new-token"
			)
			#expect(second.query("after") == "1")
		}

		@Test("reports connected again under a changed token")
		func reportsConnectedAgain() async throws {
			StandInServer.answer(with: [
				.message(server: "a", number: 1, text: "one"),
				.message(server: "a", number: 2, text: "two"),
			])
			_ = try await client.hear()
			await client.change(token: "new-token")
			_ = try await client.hear()

			var reported: [ServeClient.Connection] = []
			for await connection in client.connections.prefix(2) {
				reported.append(connection)
			}
			#expect(reported == [.connected, .connected])
		}

		@Test("sends a reply refused under a replaced token again, with the same id")
		func resendsUnderTheNewToken() async throws {
			let client = client
			StandInServer.answer(with: [
				.after({ await client.change(token: "new-token") }, .status(401)),
				.status(204),
			])
			try await client.reply("hello")

			let asked = StandInServer.asked
			#expect(asked.count == 2)
			#expect(
				asked[1].value(forHTTPHeaderField: "Authorization")
					== "Bearer new-token"
			)
			#expect(asked[1].query("id") == asked[0].query("id"))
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
}

private func makeClient(retryDelay: Duration = .zero) -> ServeClient {
	ServeClient(
		address: URL(string: "http://stand-in:4837")!,
		token: "pairing-token",
		retryDelay: retryDelay,
		configuration: StandInServer.configuration()
	)
}
