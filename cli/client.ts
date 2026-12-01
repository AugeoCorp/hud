import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";

/** Queues `message` for the phone to speak to The Operator. */
export function say(address: string, message: string) {
	return post(`${address}${toOperatorPath}`, message);
}

/** Waits, until `signal` aborts, for the next thing The Operator says. */
export function listen(address: string, signal?: AbortSignal) {
	return waitForMessage(`${address}${fromOperatorPath}`, { signal });
}

/** The phone's side of `say`: waits for the next thing to speak. */
export function hear(address: string, signal?: AbortSignal) {
	return waitForMessage(`${address}${toOperatorPath}`, { signal });
}

/** The phone's side of `listen`: reports something The Operator said. */
export function reply(address: string, message: string) {
	return post(`${address}${fromOperatorPath}`, message);
}

async function post(url: string, message: string) {
	await request(url, { method: "POST", body: message });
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
	const response = await fetch(url, {
		...options,
		headers: { [clientHeader]: "cli" },
	}).catch((cause: unknown) => {
		throw new Error(`Can't reach ${url}. Is \`hud serve\` running?`, {
			cause,
		});
	});
	if (!response.ok) {
		throw new Error(`${url} answered ${response.status}.`);
	}
	return response;
}
