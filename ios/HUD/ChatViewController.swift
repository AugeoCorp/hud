import OSLog
import UIKit

/// A typed conversation with the agent through `hud serve`. Hearing and
/// replying run side by side, as `hud chat` does; replies go out one at a time,
/// in the order they were typed.
final class ChatViewController: UIViewController, UITextFieldDelegate {
	private let addressField = UITextField()
	private let tokenField = UITextField()
	private let statusLabel = UILabel()
	private let transcriptView = UITextView()
	private let messageField = UITextField()
	private let logger = Logger(subsystem: "com.augeocorp.hud", category: "chat")

	private var address = UserDefaults.standard.url(
		forKey: ChatViewController.addressKey
	)
	private var token: String?
	private var tokenUnreadable = false
	private var tokenRefused = false

	private var client: ServeClient?
	private var outgoing: AsyncStream<String>.Continuation?
	private var hearing: Task<Void, Never>?
	private var sending: Task<Void, Never>?
	private var watchingConnection: Task<Void, Never>?

	private static let addressKey = "serveURL"

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = .systemBackground
		do {
			token = try PairingToken.load()
		} catch {
			tokenUnreadable = true
			logger.error(
				"Can't read the pairing token: \(String(describing: error), privacy: .public)"
			)
		}
		layout()

		// iOS suspends the app in the background, which can leave a hear
		// waiting on a dead connection. The cursor survives, so asking again
		// loses nothing.
		NotificationCenter.default.addObserver(
			self,
			selector: #selector(startHearing),
			name: UIApplication.willEnterForegroundNotification,
			object: nil
		)
		connect()
	}

	func textFieldShouldReturn(_ textField: UITextField) -> Bool {
		guard textField !== messageField else {
			if send(textField.text ?? "") {
				textField.text = ""
			}
			return false
		}
		textField.resignFirstResponder()
		let typedAddress = URL(typedAddress: addressField.text ?? "")
		let typedToken = (tokenField.text ?? "")
			.trimmingCharacters(in: .whitespaces)
		let tokenChanged = !typedToken.isEmpty && typedToken != token
		if tokenChanged {
			save(token: typedToken)
		}
		if typedAddress != address {
			address = typedAddress
			UserDefaults.standard.set(typedAddress, forKey: Self.addressKey)
			connect()
		} else if tokenChanged {
			changeToken()
		}
		return true
	}

	/// Starts a fresh conversation with `hud serve` at `address`.
	private func connect() {
		disconnect()
		guard let address, let token else {
			statusLabel.text =
				tokenUnreadable
				? "Couldn't read the pairing token. Enter it again."
				: "Enter the hud serve address and pairing token."
			return
		}

		let client = ServeClient(address: address, token: token)
		let (messages, outgoing) = AsyncStream.makeStream(of: String.self)
		self.client = client
		self.outgoing = outgoing
		statusLabel.text = "Connecting to hud serve."

		watchingConnection = Task { [weak self] in
			for await connection in client.connections {
				self?.show(connection)
			}
		}
		sending = Task { [weak self] in
			for await message in messages {
				do {
					try await client.reply(message)
				} catch is CancellationError {
					return
				} catch {
					self?.append(speaker: "Not sent", message)
					self?.show(error)
				}
			}
		}
		startHearing()
	}

	/// Keeps the conversation, and what has been heard, under the new token.
	private func changeToken() {
		guard let client, let token else { return connect() }
		tokenRefused = false
		Task { [weak self] in
			await client.change(token: token)
			self?.startHearing()
		}
	}

	private func disconnect() {
		[hearing, sending, watchingConnection].forEach { $0?.cancel() }
		outgoing?.finish()
		outgoing = nil
		client = nil
		tokenRefused = false
	}

	/// Asks again from the cursor, once the hear before has ended, so two are
	/// never in flight.
	@objc private func startHearing() {
		guard let client, !tokenRefused else { return }
		let previous = hearing
		previous?.cancel()
		hearing = Task { [weak self] in
			await previous?.value
			do {
				while true {
					let message = try await client.hear()
					self?.append(speaker: "Agent", message)
				}
			} catch {
				self?.show(error)
			}
		}
	}

	/// Queues `text` to be sent, unless it's empty or can't be sent.
	private func send(_ text: String) -> Bool {
		let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard let outgoing, !tokenRefused, !message.isEmpty else { return false }
		append(speaker: "You", message)
		outgoing.yield(message)
		return true
	}

	private func save(token: String) {
		self.token = token
		tokenUnreadable = false
		do {
			try PairingToken.save(token)
		} catch {
			logger.error(
				"Can't save the pairing token: \(String(describing: error), privacy: .public)"
			)
		}
	}

	private func append(speaker: String, _ message: String) {
		transcriptView.text = (transcriptView.text ?? "")
			+ "\(speaker): \(message)\n\n"
		transcriptView.scrollRangeToVisible(
			NSRange(location: transcriptView.text.utf16.count, length: 0)
		)
	}

	private func show(_ connection: ServeClient.Connection) {
		switch connection {
		case .connected:
			statusLabel.text = "Connected to hud serve."
		case .retrying(let error):
			logger.info(
				"Retrying hud serve: \(error.localizedDescription, privacy: .public)"
			)
			statusLabel.text =
				"Can't reach hud serve, retrying: \(error.localizedDescription)"
		case .unavailable(let status):
			logger.info("Retrying hud serve after \(status)")
			statusLabel.text = "hud serve answered \(status), retrying."
		}
	}

	private func show(_ error: any Error) {
		guard !(error is CancellationError) else { return }
		logger.error("hud serve: \(String(describing: error), privacy: .public)")
		switch error as? ServeClient.Failure {
		case .wrongToken:
			tokenRefused = true
			statusLabel.text =
				"hud serve refused the pairing token. Enter it again."
		case .unexpectedAnswer(let status):
			statusLabel.text = "hud serve answered \(status), a bug in the app."
		case .unreadableMessage:
			statusLabel.text = "hud serve sent a message the app can't read."
		case nil:
			statusLabel.text = error.localizedDescription
		}
	}

	private func layout() {
		addressField.placeholder = "http://100.x.y.z:4837"
		addressField.text = address?.absoluteString
		addressField.keyboardType = .URL
		addressField.returnKeyType = .go

		tokenField.placeholder = "Pairing token"
		tokenField.text = token
		tokenField.isSecureTextEntry = true
		tokenField.returnKeyType = .go

		messageField.placeholder = "Message"
		messageField.returnKeyType = .send

		[addressField, tokenField, messageField].forEach { field in
			field.borderStyle = .roundedRect
			field.autocapitalizationType = .none
			field.autocorrectionType = .no
			field.clearButtonMode = .whileEditing
			field.delegate = self
		}
		messageField.autocapitalizationType = .sentences
		messageField.autocorrectionType = .default

		statusLabel.font = .preferredFont(forTextStyle: .body)
		statusLabel.textColor = .secondaryLabel
		statusLabel.numberOfLines = 0

		transcriptView.font = .preferredFont(forTextStyle: .body)
		transcriptView.isEditable = false
		transcriptView.setContentHuggingPriority(.defaultLow - 1, for: .vertical)

		let stack = UIStackView(arrangedSubviews: [
			addressField, tokenField, statusLabel, transcriptView, messageField,
		])
		stack.axis = .vertical
		stack.spacing = 16
		stack.translatesAutoresizingMaskIntoConstraints = false
		view.addSubview(stack)

		let margins = view.layoutMarginsGuide
		NSLayoutConstraint.activate([
			stack.topAnchor.constraint(
				equalTo: view.safeAreaLayoutGuide.topAnchor,
				constant: 24
			),
			stack.leadingAnchor.constraint(equalTo: margins.leadingAnchor),
			stack.trailingAnchor.constraint(equalTo: margins.trailingAnchor),
			stack.bottomAnchor.constraint(
				equalTo: view.keyboardLayoutGuide.topAnchor,
				constant: -16
			),
		])
	}
}
