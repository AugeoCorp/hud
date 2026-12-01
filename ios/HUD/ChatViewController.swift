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

	private var client: ServeClient?
	private var outgoing: AsyncStream<String>.Continuation?
	private var hearing: Task<Void, Never>?
	private var sending: Task<Void, Never>?
	private var watchingConnection: Task<Void, Never>?

	private static let addressKey = "serveURL"

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = .systemBackground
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
		UserDefaults.standard.set(
			URL(typedAddress: addressField.text ?? ""),
			forKey: Self.addressKey
		)
		PairingToken.save(
			(tokenField.text ?? "").trimmingCharacters(in: .whitespaces)
		)
		connect()
		return true
	}

	private func connect() {
		disconnect()
		guard
			let address = UserDefaults.standard.url(forKey: Self.addressKey),
			let token = PairingToken.load()
		else {
			statusLabel.text = "Enter the hud serve address and pairing token."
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
			do {
				for await message in messages {
					try await client.reply(message)
				}
			} catch {
				self?.show(error)
			}
		}
		startHearing()
	}

	private func disconnect() {
		[hearing, sending, watchingConnection].forEach { $0?.cancel() }
		outgoing?.finish()
		outgoing = nil
		client = nil
	}

	@objc private func startHearing() {
		guard let client else { return }
		hearing?.cancel()
		hearing = Task { [weak self] in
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

	/// Queues `text` to be sent, unless it's empty or there's no `hud serve` to
	/// send it to.
	private func send(_ text: String) -> Bool {
		let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard let outgoing, !message.isEmpty else { return false }
		append(speaker: "You", message)
		outgoing.yield(message)
		return true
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
		}
	}

	private func show(_ error: any Error) {
		guard !(error is CancellationError) else { return }
		logger.error("hud serve: \(String(describing: error), privacy: .public)")
		switch error as? ServeClient.Failure {
		case .wrongToken:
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
		addressField.text = UserDefaults.standard
			.url(forKey: Self.addressKey)?.absoluteString
		addressField.keyboardType = .URL
		addressField.returnKeyType = .go

		tokenField.placeholder = "Pairing token"
		tokenField.text = PairingToken.load()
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
