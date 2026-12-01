export type NumberedMessage = { number: number; text: string };

/**
 * Messages for one reader who might not receive what was sent. Each message
 * gets the next number, and stays until the reader asks for something after
 * it, so asking again with the same cursor gives the same message again.
 */
export class Outbox {
	#messages: NumberedMessage[] = [];
	#lastNumber = 0;
	#wakers = new Set<() => void>();

	get lastNumber() {
		return this.#lastNumber;
	}

	put(text: string) {
		this.#lastNumber += 1;
		this.#messages.push({ number: this.#lastNumber, text });
		this.#wakers.forEach((wake) => {
			wake();
		});
	}

	/**
	 * Resolves with the oldest message numbered after `after`, and forgets the
	 * ones up to `after`. Resolves with `undefined` once `signal` aborts.
	 */
	next(
		after: number,
		signal: AbortSignal,
	): Promise<NumberedMessage | undefined> {
		this.#messages = this.#messages.filter(({ number }) => number > after);
		const [oldest] = this.#messages;
		if (oldest || signal.aborted) {
			return Promise.resolve(oldest);
		}
		return new Promise((resolve) => {
			const finish = (message?: NumberedMessage) => {
				this.#wakers.delete(wake);
				signal.removeEventListener("abort", giveUp);
				resolve(message);
			};
			const wake = () => finish(this.#messages[0]);
			const giveUp = () => finish(undefined);
			this.#wakers.add(wake);
			signal.addEventListener("abort", giveUp, { once: true });
		});
	}
}
