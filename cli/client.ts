import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";

/** Queues `message` for the phone to speak to The Operator. */
export function say(address: string, message: string) {
	return post(`${address}${toOperatorPath}`, message);
}

/** Waits, for as long as it takes, for the next thing The Operator says. */
export function listen(address: string) {
	return waitForMessage(`${address}${fromOperatorPath}`);
}

async function post(url: string, message: string) {
	await request(url, { method: "POST", body: message });
}

async function waitForMessage(url: string): Promise<string> {
	const response = await request(url, {});
	return response.status === 200 ? response.text() : waitForMessage(url);
}

async function request(url: string, options: RequestInit) {
	const response = await send(url, options);
	if (!response.ok) {
		throw new Error(`${url} answered ${response.status}.`);
	}
	return response;
}

/** Every request to `hud serve` goes through here. */
function send(url: string, options: RequestInit) {
	return fetch(url, {
		...options,
		headers: { [clientHeader]: "cli" },
	}).catch((cause: unknown) => {
		throw unreachable(url, cause);
	});
}

function unreachable(url: string, cause?: unknown) {
	return new Error(`Can't reach ${url}. Is \`hud serve\` running?`, {
		cause,
	});
}
