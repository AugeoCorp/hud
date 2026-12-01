import Foundation
import Synchronization

/// Stands in for `hud serve` inside a `URLSession`: answers each request with
/// the next of the answers it was given, then the last again, and keeps every
/// request it was asked.
final class StandInServer: URLProtocol {
	indirect enum Answer: Sendable {
		case status(Int)
		case message(server: String, number: Int, text: String)
		case fail(URLError.Code)
		/// Never answers, as `hud serve` does while it holds a hear.
		case hold
		/// Runs `action`, as if it happened while `hud serve` was answering,
		/// then answers.
		case after(_ action: @Sendable () async -> Void, Answer)
	}

	private struct Script {
		var answers: [Answer] = []
		var asked: [URLRequest] = []
	}

	private static let script = Mutex(Script())

	static var asked: [URLRequest] {
		script.withLock { $0.asked }
	}

	static func answer(with answers: [Answer]) {
		script.withLock { $0 = Script(answers: answers) }
	}

	/// Returns once `count` requests have arrived.
	static func waitUntilAsked(times count: Int) async {
		while asked.count < count {
			await Task.yield()
		}
	}

	static func configuration() -> URLSessionConfiguration {
		let configuration = URLSessionConfiguration.ephemeral
		configuration.protocolClasses = [StandInServer.self]
		return configuration
	}

	override class func canInit(with request: URLRequest) -> Bool {
		true
	}

	override class func canonicalRequest(for request: URLRequest) -> URLRequest {
		request
	}

	override func startLoading() {
		let answer = Self.script.withLock { script in
			let answer = script.answers[
				min(script.asked.count, script.answers.count - 1)
			]
			script.asked.append(request)
			return answer
		}
		respond(with: answer)
	}

	override func stopLoading() {}

	private func respond(with answer: Answer) {
		switch answer {
		case .status(let status):
			finish(status: status, body: Data())
		case .message(let server, let number, let text):
			let message: [String: Any] = [
				"server": server, "number": number, "text": text,
			]
			let body = try! JSONSerialization.data(withJSONObject: message)
			finish(status: 200, body: body)
		case .fail(let code):
			client?.urlProtocol(self, didFailWithError: URLError(code))
		case .hold:
			break
		case .after(let action, let answer):
			// URLSession waits for this request until the stand-in answers, and
			// touches it from no other task meanwhile.
			nonisolated(unsafe) let standIn = self
			Task {
				await action()
				standIn.respond(with: answer)
			}
		}
	}

	private func finish(status: Int, body: Data) {
		let response = HTTPURLResponse(
			url: request.url!,
			statusCode: status,
			httpVersion: "HTTP/1.1",
			headerFields: nil
		)!
		client?.urlProtocol(
			self,
			didReceive: response,
			cacheStoragePolicy: .notAllowed
		)
		client?.urlProtocol(self, didLoad: body)
		client?.urlProtocolDidFinishLoading(self)
	}
}

extension URLRequest {
	func query(_ name: String) -> String? {
		URLComponents(url: url!, resolvingAgainstBaseURL: false)?
			.queryItems?.first { $0.name == name }?.value
	}

	/// `URLSession` hands a stand-in the body as a stream, not `httpBody`.
	var bodyText: String {
		guard let stream = httpBodyStream else { return "" }
		stream.open()
		defer { stream.close() }
		var body = Data()
		var buffer = [UInt8](repeating: 0, count: 1024)
		while stream.hasBytesAvailable {
			let count = stream.read(&buffer, maxLength: buffer.count)
			guard count > 0 else { break }
			body.append(buffer, count: count)
		}
		return String(decoding: body, as: UTF8.self)
	}
}
