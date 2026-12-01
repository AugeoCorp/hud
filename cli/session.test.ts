// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Phone, say } from "./client.ts";
import { clientHeader, fromOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";
import { type Pickup, session } from "./session.ts";
import { bearer, testToken } from "./token.test.support.ts";

const standIn = {
	program: process.execPath,
	programArguments: [`${import.meta.dirname}/session.test.support.ts`],
};

describe("session()", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;
	let stop: AbortController;
	let running: Promise<void>;
	let phone: Phone;
	let heldPid: number | undefined;
	let waitingListeners: number;

	beforeEach(async () => {
		server = await startServer({
			port: 0,
			holdMilliseconds: 20,
			token: testToken,
		});
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		waitingListeners = 0;
		server.on("request", (request, response) => {
			if (request.method === "GET" && request.url === fromOperatorPath) {
				waitingListeners += 1;
				response.on("close", () => {
					waitingListeners -= 1;
				});
			}
		});
		stop = new AbortController();
		phone = new Phone(address, testToken);
	});

	afterEach(() => {
		if (heldPid !== undefined && isRunning(heldPid)) {
			process.kill(heldPid, "SIGKILL");
		}
		server.closeAllConnections();
		server.close();
	});

	function startSession(command = standIn, pickup: Pickup = {}) {
		running = session(address, testToken, stop.signal, pickup, command);
		// A failure is checked by the test that expects it.
		running.catch(() => {});
	}

	function operatorSays(message: string) {
		return phone.reply(message);
	}

	function phoneHears() {
		return phone.hear();
	}

	/** Starts a turn the stand-in won't finish until `finishHeldTurn()`. */
	async function holdTurnOpen() {
		await operatorSays("hold");
		heldPid = Number((await phoneHears())?.replace("pid ", ""));
	}

	function finishHeldTurn() {
		process.kill(heldPid as number, "SIGUSR1");
	}

	function isRunning(pid: number | undefined) {
		try {
			process.kill(pid as number, 0);
			return true;
		} catch {
			return false;
		}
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
			return JSON.parse((await phoneHears()) ?? "");
		}

		it("carries on the most recent in place", async () => {
			expect(await argumentsGiven({ continue: true })).toEqual([
				"--permission-mode",
				"auto",
				"--continue",
			]);
		});

		it("carries on the one with the given id in place", async () => {
			expect(await argumentsGiven({ resume: id })).toEqual([
				"--permission-mode",
				"auto",
				`--resume=${id}`,
			]);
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

	describe("when it starts `claude`", () => {
		it("asks for auto permission mode", async () => {
			startSession();
			await operatorSays("arguments");

			expect(JSON.parse((await phoneHears()) ?? "")).toEqual([
				"--permission-mode",
				"auto",
			]);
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

		it("doesn't say the session ended", async () => {
			await phoneHears();
			await running;
			await say(address, testToken, "after");

			expect(await phoneHears()).toBe("after");
		});
	});

	describe("when stopped while a turn is held open", () => {
		beforeEach(async () => {
			startSession();
			await holdTurnOpen();
			stop.abort();
			// Until the server notices the hung up `listen`, it would still hand
			// that listener the next message.
			await vi.waitFor(() => expect(waitingListeners).toBe(0));
		});

		it("leaves what The Operator says next for whoever listens", async () => {
			await operatorSays("late");
			const response = await fetch(`${address}${fromOperatorPath}`, {
				headers: { [clientHeader]: "test", authorization: bearer() },
			});
			await finishHeldTurn();
			await running;

			expect(await response.text()).toBe("late");
		});
	});

	describe("when `hud serve` goes away during a turn", () => {
		beforeEach(async () => {
			startSession();
			await holdTurnOpen();
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		});

		it("fails with the error from reaching `hud serve`", async () => {
			await expect(running).rejects.toThrow(/Is `hud serve` running\?/);
		});

		it("has ended `claude` by the time it fails", async () => {
			await running.catch(() => {});

			expect(isRunning(heldPid)).toBe(false);
		});
	});

	describe("when stopped before it starts", () => {
		it("starts nothing", async () => {
			stop.abort();

			await expect(
				session(
					address,
					testToken,
					stop.signal,
					{},
					{
						program: "hud-test-no-such-program",
						programArguments: [],
					},
				),
			).resolves.toBeUndefined();
		});

		it("still refuses a pickup that makes no sense", async () => {
			stop.abort();

			await expect(
				session(
					address,
					testToken,
					stop.signal,
					{ resume: "not-a-uuid" },
					standIn,
				),
			).rejects.toThrow(/needs a session id/);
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

		it("tells The Operator the session ended", async () => {
			expect(await phoneHears()).toBe("The session ended.");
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

		it("tells The Operator the session ended", async () => {
			expect(await phoneHears()).toBe("The session ended.");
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

	describe("with a token the server doesn't know", () => {
		beforeEach(() => {
			running = session(address, "not-the-token", stop.signal, {}, standIn);
			running.catch(() => {});
		});

		it("fails plainly", async () => {
			await expect(running).rejects.toThrow(/didn't accept the token/);
		});
	});
});
