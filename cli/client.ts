import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";

/** Queues `message` for the phone to speak to The Operator. */
export async function say(address: string, message: string) {
	await request(`${address}${toOperatorPath}`, {
		method: "POST",
		body: message,
	});
}

/** Waits, for as long as it takes, for the next thing The Operator says. */
export async function listen(address: string): Promise<string> {
	const response = await request(`${address}${fromOperatorPath}`, {});
	return response.status === 200 ? response.text() : listen(address);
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
