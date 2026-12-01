import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { Phone } from "./client.ts";

/**
 * Stands in for the phone: writes what the agent says to `output` and sends
 * each line read from `input` as something The Operator said. Resolves when
 * `input` ends, and rejects if `hud serve` can't be reached at the start.
 */
export async function chat(
	address: string,
	token: string,
	input: Readable,
	output: Writable,
) {
	const phone = new Phone(address, token);
	const stopHearing = new AbortController();
	const lines = createInterface({ input });
	try {
		await Promise.race([
			hearAgent(phone, output, stopHearing.signal),
			sendLines(phone, lines),
		]);
	} finally {
		stopHearing.abort();
		lines.close();
	}
}

async function hearAgent(phone: Phone, output: Writable, signal: AbortSignal) {
	while (!signal.aborted) {
		const message = await phone.hear(signal);
		if (message !== undefined) {
			output.write(`${message}\n`);
		}
	}
}

async function sendLines(phone: Phone, lines: AsyncIterable<string>) {
	for await (const line of lines) {
		if (line.trim()) {
			await phone.reply(line);
		}
	}
}
