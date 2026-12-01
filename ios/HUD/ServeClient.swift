import Foundation

/// The phone's side of `hud serve`: hears what the agent says and reports what
/// The Operator says. A dropped connection is retried until it comes back, so
/// a restart or a network change is only a pause. Nothing is lost or repeated:
/// hearing advances its cursor only once an answer is in hand, and a reply is
/// resent with the same id, which `hud serve` delivers once.
actor ServeClient {
	enum Connection: Equatable, Sendable {
		case connected
		case retrying(URLError)
	}

	enum Failure: Error, Equatable {
		case wrongToken
		case unexpectedAnswer(status: Int)
		case unreadableMessage
	}

	/// Each change in whether `hud serve` answers.
	nonisolated let connections: AsyncStream<Connection>

	private let address: URL
	private let token: String
	private let session: URLSession
	private let connectionContinuation: AsyncStream<Connection>.Continuation
	private var connection: Connection?
	private var cursor: Cursor?

	// `hud serve` holds a hear for 60 seconds before answering 204, so the
	// default 60 second timeout would fire just as it answers.
	private static let hearTimeout: TimeInterval = 90
	private static let replyTimeout: TimeInterval = 15
	private static let retryDelay = Duration.seconds(1)

	init(
		address: URL,
		token: String,
		configuration: URLSessionConfiguration = .ephemeral
	) {
		self.address = address
		self.token = token
		session = URLSession(configuration: configuration)
		let (connections, continuation) = AsyncStream.makeStream(
			of: Connection.self
		)
		self.connections = connections
		connectionContinuation = continuation
	}

	deinit {
		connectionContinuation.finish()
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
			let (status, body) = try await exchange(request)
			guard status == 200 else { continue }
			guard
				let spoken = try? JSONDecoder().decode(
					SpokenMessage.self,
					from: body
				)
			else { throw Failure.unreadableMessage }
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
		_ = try await exchange(request)
	}

	/// The status and body of the first whole answer to `request`.
	private func exchange(
		_ request: URLRequest
	) async throws -> (status: Int, body: Data) {
		while true {
			do {
				let (body, response) = try await session.data(for: request)
				guard let response = response as? HTTPURLResponse else {
					throw URLError(.badServerResponse)
				}
				switch response.statusCode {
				case 200..<300:
					report(.connected)
					return (response.statusCode, body)
				case 401:
					throw Failure.wrongToken
				default:
					throw Failure.unexpectedAnswer(status: response.statusCode)
				}
			} catch let error as URLError {
				try Task.checkCancellation()
				report(.retrying(error))
				try await Task.sleep(for: Self.retryDelay)
			}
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
		request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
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
