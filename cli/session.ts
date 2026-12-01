import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { listen, say } from "./client.ts";

// Auto mode, always: with nobody at the terminal to approve a tool call, the
// default mode would refuse any that needs approval. Added in `session`, so a
// stand-in for `claude` sees it too.
const permissionArguments = ["--permission-mode", "auto"];

const claudeCommand = {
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

/** Which conversation to carry on. With neither, a new one starts. */
export type Pickup = { continue?: boolean; resume?: string };

/**
 * Runs a headless Claude Code session in the current directory. What The
 * Operator says goes in as messages, and the text each turn ends with is said
 * back. Resolves after `stop` aborts and the session has finished its current
 * turn, and said what it ended with. Returns at once if `stop` has already
 * aborted. Rejects if `claude` can't start or exits by itself, or if `hud serve`
 * can't be reached, in which case it ends `claude` first. Refuses, without
 * starting `claude`, a `pickup` that asks for both `continue` and `resume`, or
 * whose `resume` isn't a UUID, even when `stop` has already aborted.
 */
export async function session(
	address: string,
	token: string,
	stop: AbortSignal,
	pickup: Pickup,
	{ program, programArguments } = claudeCommand,
) {
	const pickupArguments = pickupFlags(pickup);
	if (stop.aborted) {
		return;
	}
	const child = spawn(
		program,
		[...programArguments, ...permissionArguments, ...pickupArguments],
		{ stdio: ["pipe", "pipe", "inherit"] },
	);
	// A write after `claude` has gone is reported through its exit instead.
	child.stdin.on("error", () => {});
	const closeInput = () => child.stdin.end();
	// No `listen` may be left waiting once nothing can take its message.
	const listening = new AbortController();
	stop.addEventListener(
		"abort",
		() => {
			closeInput();
			listening.abort();
		},
		{ once: true },
	);

	let claudeEnded = false;
	const exited = new Promise<string>((resolve, reject) => {
		child.once("error", (error: NodeJS.ErrnoException) => {
			claudeEnded = true;
			reject(
				new Error(
					error.code === "ENOENT"
						? `Can't start \`${program}\`. Is it installed?`
						: `Can't start \`${program}\`: ${error.message}`,
				),
			);
		});
		child.once("close", (code, signal) => {
			claudeEnded = true;
			listening.abort();
			resolve(
				`exited with ${code === null ? `signal ${signal}` : `code ${code}`}`,
			);
		});
	});

	try {
		const [outcome] = await Promise.all([
			exited,
			sayResults(address, token, child.stdout),
			passMessagesOn(address, token, child.stdin, listening.signal),
		]);
		if (!stop.aborted) {
			throw new Error(`\`${program}\` ${outcome}.`);
		}
	} finally {
		listening.abort();
		closeInput();
		if (claudeEnded && !stop.aborted) {
			// The failure being thrown is the one to report, not this one.
			await say(address, token, "The session ended.").catch(() => {});
		}
		if (!claudeEnded && !stop.aborted) {
			// Only a failure gets here. Closing input doesn't stop a running turn,
			// and nobody can hear or stop `claude` any more.
			child.kill();
			await exited.catch(() => {});
		}
	}
}

const uuidPattern =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Resumes in place, on the assumption that the conversation isn't open
// anywhere else. If it is, each process silently drops the other's turns.
// The id goes in one argument with its flag, so one starting with `-` can't be
// read as an option.
function pickupFlags({ continue: continueLast, resume }: Pickup) {
	if (continueLast && resume !== undefined) {
		throw new Error("Give --continue or --resume, not both.");
	}
	if (resume !== undefined && !uuidPattern.test(resume)) {
		throw new Error("--resume needs a session id, which is a UUID.");
	}
	if (continueLast) {
		return ["--continue"];
	}
	return resume === undefined ? [] : [`--resume=${resume}`];
}

async function passMessagesOn(
	address: string,
	token: string,
	input: Writable,
	until: AbortSignal,
) {
	while (!until.aborted) {
		// An abort surfaces as a failed request, which is no failure here.
		const message = await listen(address, token, until).catch(
			(error: Error) => {
				if (!until.aborted) {
					throw error;
				}
			},
		);
		if (message !== undefined) {
			input.write(`${JSON.stringify(userMessage(message))}\n`);
		}
	}
}

async function sayResults(address: string, token: string, output: Readable) {
	for await (const line of createInterface({ input: output })) {
		const text = spokenText(line);
		if (text !== undefined) {
			await say(address, token, text);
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
	const { subtype } = output;
	if (
		output.is_error === true ||
		(typeof subtype === "string" && subtype !== "success")
	) {
		const reason = typeof subtype === "string" ? subtype : "no reason given";
		return `That didn't go through: ${text || reason}`;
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
