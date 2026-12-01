/**
 * Messages going one way. A message put while nobody is waiting is kept until
 * someone takes it, and each message goes to exactly one taker.
 */
export class Mailbox {
	#messages: string[] = [];
	#waiters: ((message: string) => void)[] = [];

	put(message: string) {
		const waiter = this.#waiters.shift();
		if (waiter) {
			waiter(message);
		} else {
			this.#messages.push(message);
		}
	}

	/** Puts a message its taker never received back first in line. */
	putBack(message: string) {
		const waiter = this.#waiters.shift();
		if (waiter) {
			waiter(message);
		} else {
			this.#messages.unshift(message);
		}
	}

	/** Resolves with the next message, or `undefined` once `signal` aborts. */
	take(signal: AbortSignal): Promise<string | undefined> {
		if (signal.aborted) {
			return Promise.resolve(undefined);
		}
		const message = this.#messages.shift();
		if (message !== undefined) {
			return Promise.resolve(message);
		}
		return new Promise((resolve) => {
			const waiter = (message: string) => {
				signal.removeEventListener("abort", giveUp);
				resolve(message);
			};
			const giveUp = () => {
				this.#waiters = this.#waiters.filter((other) => other !== waiter);
				resolve(undefined);
			};
			this.#waiters.push(waiter);
			signal.addEventListener("abort", giveUp, { once: true });
		});
	}
}
