import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { hear, reply } from "./client.ts";

/**
 * Stands in for the phone: writes what the agent says to `output` and sends
 * each line read from `input` as something The Operator said. Resolves when
 * `input` ends, and rejects if `hud serve` can't be reached.
 */
export async function chat(address: string, input: Readable, output: Writable) {
	const stopHearing = new AbortController();
	const lines = createInterface({ input });
	try {
		await Promise.race([
			hearAgent(address, output, stopHearing.signal),
			sendLines(address, lines),
		]);
	} finally {
		stopHearing.abort();
		lines.close();
	}
}

async function hearAgent(
	address: string,
	output: Writable,
	signal: AbortSignal,
) {
	while (!signal.aborted) {
		const message = await hear(address, signal).catch((error: Error) => {
			if (!signal.aborted) {
				throw error;
			}
		});
		if (message !== undefined) {
			output.write(`${message}\n`);
		}
	}
}

async function sendLines(address: string, lines: AsyncIterable<string>) {
	for await (const line of lines) {
		if (line.trim()) {
			await reply(address, line);
		}
	}
}
