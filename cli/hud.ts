import { defineCommand, runMain } from "citty";

import { chat } from "./chat.ts";
import { listen, say } from "./client.ts";
import { port } from "./protocol.ts";
import { startServer } from "./server.ts";
import { session } from "./session.ts";

const address = `http://127.0.0.1:${port}`;
// Under the five minutes Node's fetch waits for an answer before giving up.
const holdMilliseconds = 60_000;

const serve = defineCommand({
	meta: {
		name: "serve",
		description: "Carry messages between the agent and the phone",
	},
	run: () =>
		reportFailure(async () => {
			await startServer({ port, holdMilliseconds });
			console.log(`hud is listening on ${address}`);
		}),
});

const sayCommand = defineCommand({
	meta: { name: "say", description: "Say something to The Operator" },
	args: {
		message: {
			type: "positional",
			description: "What to say",
			required: true,
		},
	},
	run: ({ args }) => reportFailure(() => say(address, args.message)),
});

const listenCommand = defineCommand({
	meta: {
		name: "listen",
		description: "Wait for The Operator to speak, then print what they said",
	},
	run: () => reportFailure(async () => console.log(await listen(address))),
});

const chatCommand = defineCommand({
	meta: {
		name: "chat",
		description: "Stand in for the phone: read the agent, type as The Operator",
	},
	run: () => reportFailure(() => chat(address, process.stdin, process.stdout)),
});

const sessionCommand = defineCommand({
	meta: {
		name: "session",
		description:
			"Run a headless Claude Code session here and talk to it through hud serve",
	},
	args: {
		continue: {
			type: "boolean",
			description: "Carry on the most recent conversation in this directory",
		},
		resume: {
			type: "string",
			description: "Carry on the conversation with this session id",
		},
	},
	run: ({ args }) => {
		const stop = new AbortController();
		process.once("SIGINT", () => stop.abort());
		process.once("SIGTERM", () => stop.abort());
		return reportFailure(() => session(address, stop.signal, args));
	},
});

runMain(
	defineCommand({
		meta: {
			name: "hud",
			description: "Talk with The Operator through their phone",
		},
		subCommands: {
			serve,
			say: sayCommand,
			listen: listenCommand,
			chat: chatCommand,
			session: sessionCommand,
		},
	}),
);

function reportFailure(action: () => Promise<void>) {
	return action().catch((error: Error) => {
		console.error(error.message);
		process.exitCode = 1;
	});
}
