// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";
import { type Pickup, session } from "./session.ts";

const standIn = {
	program: process.execPath,
	programArguments: [`${import.meta.dirname}/session.test.support.ts`],
};

describe("session()", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;
	let stop: AbortController;
	let running: Promise<void>;

	beforeEach(async () => {
		server = await startServer({ port: 0, holdMilliseconds: 20 });
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		stop = new AbortController();
	});

	afterEach(() => {
		server.closeAllConnections();
		server.close();
	});

	function startSession(command = standIn, pickup: Pickup = {}) {
		running = session(address, stop.signal, pickup, command);
		// A failure is checked by the test that expects it.
		running.catch(() => {});
	}

	function operatorSays(message: string) {
		return fetch(`${address}${fromOperatorPath}`, {
			method: "POST",
			body: message,
			headers: { [clientHeader]: "test" },
		});
	}

	async function phoneHears(): Promise<string> {
		const response = await fetch(`${address}${toOperatorPath}`, {
			headers: { [clientHeader]: "test" },
		});
		return response.status === 200 ? response.text() : phoneHears();
	}

	describe("when The Operator speaks", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("hello");
		});

		it("says back the text the turn ended with", async () => {
			expect(await phoneHears()).toBe("heard hello");
		});

		it("answers each message in the order it was said", async () => {
			await operatorSays("again");

			expect([await phoneHears(), await phoneHears()]).toEqual([
				"heard hello",
				"heard again",
			]);
		});
	});

	describe("when told to pick up a conversation", () => {
		const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

		async function argumentsGiven(pickup: Pickup) {
			startSession(standIn, pickup);
			await operatorSays("arguments");
			return JSON.parse(await phoneHears());
		}

		it("starts a new one by default", async () => {
			expect(await argumentsGiven({})).toEqual([]);
		});

		it("carries on the most recent in place", async () => {
			expect(await argumentsGiven({ continue: true })).toEqual(["--continue"]);
		});

		it("carries on the one with the given id in place", async () => {
			expect(await argumentsGiven({ resume: id })).toEqual([`--resume=${id}`]);
		});

		it("refuses both at once", async () => {
			startSession(standIn, { continue: true, resume: id });

			await expect(running).rejects.toThrow(
				"Give --continue or --resume, not both.",
			);
		});

		it.each([
			["an empty string", ""],
			["a blank string", " "],
			["text that isn't a UUID", "abc-123"],
			["a UUID with something after it", `${id}\n--print`],
		])("refuses %s as an id", async (_title, resume) => {
			startSession(standIn, { resume });

			await expect(running).rejects.toThrow(
				"--resume needs a session id, which is a UUID.",
			);
		});

		it("refuses an id that starts with a dash, without starting `claude`", async () => {
			startSession(
				{ program: "hud-test-no-such-program", programArguments: [] },
				{ resume: "--dangerously-skip-permissions" },
			);

			await expect(running).rejects.toThrow(
				"--resume needs a session id, which is a UUID.",
			);
		});
	});

	describe("when a turn ends as an error", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("break");
		});

		it("tells The Operator what went wrong", async () => {
			expect(await phoneHears()).toBe(
				"That didn't go through: error_max_turns",
			);
		});
	});

	describe("when a turn ends as an error with no reason", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("break without a reason");
		});

		it("never says undefined", async () => {
			expect(await phoneHears()).toBe(
				"That didn't go through: no reason given",
			);
		});
	});

	describe("when `claude` prints lines of a shape nobody promised", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("odd");
		});

		it("says only the turn's real result", async () => {
			expect(await phoneHears()).toBe("heard odd");
		});
	});

	describe("when a turn ends with no text", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("stay quiet");
			await operatorSays("next");
		});

		it("says nothing for it and carries on", async () => {
			expect(await phoneHears()).toBe("heard next");
		});
	});

	describe("when stopped during a slow turn", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("slow");
			// `claude` has the message once it starts on it.
			await phoneHears();
			stop.abort();
		});

		it("finishes the turn and says its reply", async () => {
			expect(await phoneHears()).toBe("heard slow");
		});

		it("finishes without error", async () => {
			await expect(running).resolves.toBeUndefined();
		});

		it("leaves what The Operator says next for whoever listens", async () => {
			await running;
			await operatorSays("late");

			const response = await fetch(`${address}${fromOperatorPath}`, {
				headers: { [clientHeader]: "test" },
			});

			expect(await response.text()).toBe("late");
		});
	});

	describe("when `claude` exits by itself", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("exit now");
		});

		it("fails with the way it exited", async () => {
			await expect(running).rejects.toThrow(/exited with code 3/);
		});
	});

	describe("when `claude` isn't installed", () => {
		beforeEach(() => {
			startSession({
				program: "hud-test-no-such-program",
				programArguments: [],
			});
		});

		it("says so", async () => {
			await expect(running).rejects.toThrow(
				/Can't start `hud-test-no-such-program`. Is it installed\?/,
			);
		});
	});

	describe("without a server running", () => {
		beforeEach(async () => {
			await new Promise((resolve) => {
				server.close(resolve);
			});
			startSession();
		});

		it("says to start `hud serve`", async () => {
			await expect(running).rejects.toThrow(/Is `hud serve` running\?/);
		});
	});
});
