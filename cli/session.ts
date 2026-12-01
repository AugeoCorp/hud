import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { listen, say } from "./client.ts";

/**
 * No permission flags on purpose: what The Operator's settings already allow
 * runs, and anything else is refused and left for the model to explain.
 */
export const claudeCommand = {
	program: "claude",
	programArguments: [
		"--print",
		"--input-format",
		"stream-json",
		"--output-format",
		"stream-json",
		"--verbose",
	],
};

/**
 * Runs a headless Claude Code session in the current directory. What The
 * Operator says goes in as messages, and the text each turn ends with is said
 * back. Resolves after `stop` aborts and the session has finished its current
 * turn. Rejects if `claude` can't start or exits by itself, or if `hud serve`
 * can't be reached.
 */
export async function session(
	address: string,
	stop: AbortSignal,
	{ program, programArguments } = claudeCommand,
) {
	const child = spawn(program, programArguments, {
		stdio: ["pipe", "pipe", "inherit"],
	});
	// A write after `claude` has gone is reported through its exit instead.
	child.stdin.on("error", () => {});
	const closeInput = () => child.stdin.end();
	stop.addEventListener("abort", closeInput, { once: true });

	const exited = new Promise<string>((resolve, reject) => {
		child.once("error", (error: NodeJS.ErrnoException) =>
			reject(
				new Error(
					error.code === "ENOENT"
						? `Can't start \`${program}\`. Is it installed?`
						: `Can't start \`${program}\`: ${error.message}`,
				),
			),
		);
		child.once("close", (code, signal) =>
			resolve(
				`exited with ${code === null ? `signal ${signal}` : `code ${code}`}`,
			),
		);
	});

	try {
		const [outcome] = await Promise.race([
			Promise.all([exited, sayResults(address, child.stdout)]),
			passMessagesOn(address, child.stdin),
		]);
		if (!stop.aborted) {
			throw new Error(`\`${program}\` ${outcome}.`);
		}
	} finally {
		closeInput();
	}
}

async function passMessagesOn(
	address: string,
	input: Writable,
): Promise<never> {
	for (;;) {
		const message = await listen(address);
		input.write(`${JSON.stringify(userMessage(message))}\n`);
	}
}

async function sayResults(address: string, output: Readable) {
	for await (const line of createInterface({ input: output })) {
		const text = spokenText(line);
		if (text !== undefined) {
			await say(address, text);
		}
	}
}

function userMessage(content: string) {
	return { type: "user", message: { role: "user", content } };
}

// Every line `claude` prints is outside data: only a turn's `result` line
// matters, and anything else, including a line that isn't JSON, is skipped.
function spokenText(line: string) {
	const output = parseObject(line);
	if (output?.type !== "result") {
		return undefined;
	}
	const text = typeof output.result === "string" ? output.result.trim() : "";
	if (output.is_error === true || output.subtype !== "success") {
		return `That didn't go through: ${text || String(output.subtype)}`;
	}
	return text || undefined;
}

function parseObject(line: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(line);
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
}
