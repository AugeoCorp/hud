import UIKit

/// The phone screen: the glasses' controls and the chat with the agent.
/// Registering the scene accessory is what gets the app a glasses scene
/// (iOS 27+), and that scene only lives while the controller that registered it
/// is shown. The tab bar stays shown whichever tab is picked, so it registers.
final class PhoneTabBarController: UITabBarController {
	private var displayRegistration: UISceneAccessoryRegistration?

	override func viewDidLoad() {
		super.viewDidLoad()

		let glasses = ControllerViewController()
		glasses.tabBarItem = UITabBarItem(
			title: "Glasses",
			image: UIImage(systemName: "eyeglasses"),
			tag: 0
		)
		let chat = ChatViewController()
		chat.tabBarItem = UITabBarItem(
			title: "Chat",
			image: UIImage(systemName: "text.bubble"),
			tag: 1
		)
		viewControllers = [glasses, chat]

		let configuration = UISceneConfiguration()
		configuration.delegateClass = ExternalDisplaySceneDelegate.self
		displayRegistration = registerSceneAccessory(
			UISceneAccessory.externalNonInteractive(
				sceneConfiguration: configuration
			)
		)
	}
}
