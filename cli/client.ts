import { setTimeout as sleep } from "node:timers/promises";

import {
	afterParameter,
	clientHeader,
	fromOperatorPath,
	idParameter,
	type SpokenMessage,
	serverParameter,
	toOperatorPath,
} from "./protocol.ts";

const retryMilliseconds = 250;

/** Queues `message` for the phone to speak to The Operator. */
export async function say(address: string, token: string, message: string) {
	await request(`${address}${toOperatorPath}`, {
		method: "POST",
		body: message,
		headers: headersFor(token),
	});
}

/** Waits, until `signal` aborts, for the next thing The Operator says. */
export function listen(address: string, token: string, signal?: AbortSignal) {
	return waitForMessage(`${address}${fromOperatorPath}`, {
		signal,
		headers: headersFor(token),
	});
}

/**
 * The phone's side: hears what the agent says and reports what The Operator
 * says. Once `hud serve` has answered, a dropped connection is retried until
 * it comes back, so a restart is only a pause. A refused token is no dropped
 * connection and is not retried.
 */
export class Phone {
	#address: string;
	#headers: HeadersInit;
	#cursor: { server: string; number: number } | undefined;
	#reachedServer = false;

	constructor(address: string, token: string) {
		this.#address = address;
		this.#headers = headersFor(token);
	}

	/** Waits for the next thing to speak, or `undefined` once `signal` aborts. */
	async hear(signal?: AbortSignal): Promise<string | undefined> {
		while (!signal?.aborted) {
			const parameters = new URLSearchParams(
				this.#cursor && {
					[serverParameter]: this.#cursor.server,
					[afterParameter]: String(this.#cursor.number),
				},
			);
			const answer = await this.#exchange(`${toOperatorPath}?${parameters}`, {
				signal,
				headers: this.#headers,
			});
			if (answer?.status === 200) {
				const spoken = JSON.parse(answer.body) as SpokenMessage;
				this.#cursor = { server: spoken.server, number: spoken.number };
				return spoken.text;
			}
		}
	}

	/** Reports something The Operator said, once however often it is sent. */
	async reply(message: string) {
		const parameters = new URLSearchParams({
			[idParameter]: crypto.randomUUID(),
		});
		await this.#exchange(`${fromOperatorPath}?${parameters}`, {
			method: "POST",
			body: message,
			headers: this.#headers,
		});
	}

	async #exchange(path: string, options: RequestInit) {
		const url = `${this.#address}${path}`;
		while (!options.signal?.aborted) {
			const answer = await attempt(url, options);
			if (answer) {
				this.#reachedServer = true;
				if (!answer.ok) {
					throw refused(url, answer.status);
				}
				return answer;
			}
			if (options.signal?.aborted) {
				return;
			}
			if (!this.#reachedServer) {
				throw unreachable(url);
			}
			await sleep(retryMilliseconds, undefined, {
				signal: options.signal ?? undefined,
			}).catch(() => {});
		}
	}
}

/** The whole answer, or `undefined` if the connection failed on the way. */
async function attempt(url: string, options: RequestInit) {
	try {
		const response = await send(url, options);
		return {
			ok: response.ok,
			status: response.status,
			body: await response.text(),
		};
	} catch {
		return undefined;
	}
}

async function waitForMessage(
	url: string,
	options: RequestInit,
): Promise<string> {
	const response = await request(url, options);
	return response.status === 200
		? response.text()
		: waitForMessage(url, options);
}

async function request(url: string, options: RequestInit) {
	const response = await send(url, options);
	if (!response.ok) {
		throw refused(url, response.status);
	}
	return response;
}

function headersFor(token: string) {
	return { [clientHeader]: "cli", authorization: `Bearer ${token}` };
}

/** Every request to `hud serve` goes through here. */
function send(url: string, options: RequestInit) {
	return fetch(url, options).catch((cause: unknown) => {
		throw unreachable(url, cause);
	});
}

function refused(url: string, status: number) {
	return new Error(
		status === 401
			? "`hud serve` didn't accept the token. Restart it if the token file changed since it started."
			: `${url} answered ${status}.`,
	);
}

function unreachable(url: string, cause?: unknown) {
	return new Error(`Can't reach ${url}. Is \`hud serve\` running?`, {
		cause,
	});
}
