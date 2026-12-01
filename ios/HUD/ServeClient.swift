import Foundation

/// The phone's side of `hud serve`: hears what the agent says and reports what
/// The Operator says. A dropped connection is retried until it comes back, so
/// a restart or a network change is only a pause. Nothing is lost or repeated:
/// hearing advances its cursor only once an answer is in hand, and a reply is
/// resent with the same id, which `hud serve` delivers once. One hear at a
/// time: two at once would both be answered with the same message.
actor ServeClient {
	enum Connection: Equatable, Sendable {
		case connected
		case retrying(URLError)
		case unavailable(status: Int)
	}

	enum Failure: Error, Equatable {
		case wrongToken
		case unexpectedAnswer(status: Int)
		case unreadableMessage
	}

	/// Each change in whether `hud serve` answers.
	nonisolated let connections: AsyncStream<Connection>

	private let address: URL
	private var token: String
	private let retryDelay: Duration
	private let session: URLSession
	private let connectionContinuation: AsyncStream<Connection>.Continuation
	private var connection: Connection?
	private var cursor: Cursor?

	// `hud serve` holds a hear for 60 seconds before answering 204, so the
	// default 60 second timeout would fire just as it answers.
	private static let hearTimeout: TimeInterval = 90
	private static let replyTimeout: TimeInterval = 15
	/// Failures a network change or a restart of `hud serve` can cause. The App
	/// Transport Security refusal is here so the status line keeps showing why.
	private static let transientErrors: Set<URLError.Code> = [
		.notConnectedToInternet,
		.networkConnectionLost,
		.timedOut,
		.cannotConnectToHost,
		.cannotFindHost,
		.dnsLookupFailed,
		.appTransportSecurityRequiresSecureConnection,
	]

	init(
		address: URL,
		token: String,
		retryDelay: Duration = .seconds(1),
		configuration: URLSessionConfiguration = .ephemeral
	) {
		self.address = address
		self.token = token
		self.retryDelay = retryDelay
		session = URLSession(configuration: configuration)
		let (connections, continuation) = AsyncStream.makeStream(
			of: Connection.self
		)
		self.connections = connections
		connectionContinuation = continuation
	}

	deinit {
		session.invalidateAndCancel()
		connectionContinuation.finish()
	}

	/// Sends `token` from now on, keeping what has been heard. A request still
	/// waiting to be answered is sent again with it.
	func change(token: String) {
		self.token = token
		connection = nil
	}

	/// Waits, for as long as it takes, for the next thing the agent says.
	func hear() async throws -> String {
		while true {
			let query =
				cursor.map {
					[
						URLQueryItem(name: "server", value: $0.server),
						URLQueryItem(name: "after", value: String($0.number)),
					]
				} ?? [URLQueryItem(name: "after", value: "0")]
			let request = request(
				path: "to-operator",
				query: query,
				timeout: Self.hearTimeout
			)
			let (status, body) = try await exchange(request, accepting: [200, 204])
			guard status == 200 else { continue }
			guard
				let spoken = try? JSONDecoder().decode(
					SpokenMessage.self,
					from: body
				)
			else { throw Failure.unreadableMessage }
			guard spoken.number >= 1, !spoken.server.isEmpty else {
				throw Failure.unexpectedAnswer(status: status)
			}
			cursor = Cursor(server: spoken.server, number: spoken.number)
			return spoken.text
		}
	}

	/// Reports something The Operator said, once however often it is sent.
	func reply(_ message: String) async throws {
		var request = request(
			path: "from-operator",
			query: [URLQueryItem(name: "id", value: UUID().uuidString)],
			timeout: Self.replyTimeout
		)
		request.httpMethod = "POST"
		request.httpBody = Data(message.utf8)
		_ = try await exchange(request, accepting: [204])
	}

	/// The status and body of the first whole answer to `request` with one of
	/// the `accepted` statuses, each attempt carrying the token current then.
	private func exchange(
		_ request: URLRequest,
		accepting accepted: Set<Int>
	) async throws -> (status: Int, body: Data) {
		while true {
			let problem: Connection
			let sentToken = token
			var attempt = request
			attempt.setValue(
				"Bearer \(sentToken)",
				forHTTPHeaderField: "Authorization"
			)
			do {
				let (body, response) = try await session.data(for: attempt)
				guard let response = response as? HTTPURLResponse else {
					throw URLError(.badServerResponse)
				}
				let status = response.statusCode
				if accepted.contains(status) {
					report(.connected)
					return (status, body)
				}
				if status == 401 {
					guard sentToken != token else { throw Failure.wrongToken }
					continue
				}
				// A VPN gateway or proxy in front of `hud serve` answers 5xx when
				// it can't reach it, which is the same as a dropped connection.
				guard (500..<600).contains(status) else {
					throw Failure.unexpectedAnswer(status: status)
				}
				problem = .unavailable(status: status)
			} catch let error as URLError {
				try Task.checkCancellation()
				if error.code == .cancelled {
					throw CancellationError()
				}
				guard Self.transientErrors.contains(error.code) else { throw error }
				problem = .retrying(error)
			}
			report(problem)
			try await Task.sleep(for: retryDelay)
		}
	}

	private func request(
		path: String,
		query: [URLQueryItem],
		timeout: TimeInterval
	) -> URLRequest {
		var request = URLRequest(
			url: address.appending(path: path).appending(queryItems: query),
			cachePolicy: .reloadIgnoringLocalCacheData,
			timeoutInterval: timeout
		)
		request.setValue("ios", forHTTPHeaderField: "x-hud-client")
		return request
	}

	private func report(_ change: Connection) {
		guard change != connection else { return }
		connection = change
		connectionContinuation.yield(change)
	}
}

private struct Cursor {
	let server: String
	let number: Int
}

/// The JSON body of a 200 from `GET /to-operator`.
private struct SpokenMessage: Decodable {
	let server: String
	let number: Int
	let text: String
}
