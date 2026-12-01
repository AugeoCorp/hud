// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";
import { session } from "./session.ts";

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

	function startSession(command = standIn) {
		running = session(address, stop.signal, command);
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

	describe("when stopped", () => {
		beforeEach(async () => {
			startSession();
			await operatorSays("hello");
			await phoneHears();
			stop.abort();
		});

		it("closes the session's input and finishes without error", async () => {
			await expect(running).resolves.toBeUndefined();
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
