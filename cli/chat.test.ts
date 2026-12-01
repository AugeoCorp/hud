// @vitest-environment node

import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chat } from "./chat.ts";
import { listen, say } from "./client.ts";
import { clientHeader, fromOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";

describe("chat()", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;
	let input: PassThrough;
	let output: PassThrough;
	let chatting: Promise<void>;

	beforeEach(async () => {
		server = await startServer({ port: 0, holdMilliseconds: 20 });
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		input = new PassThrough();
		output = new PassThrough();
	});

	afterEach(async () => {
		input.end();
		await chatting?.catch(() => undefined);
		server.closeAllConnections();
		server.close();
	});

	describe("with the server running", () => {
		beforeEach(() => {
			chatting = chat(address, input, output);
		});

		it("writes what the agent says", async () => {
			await say(address, "build is green");
			const [written] = await once(output, "data");

			expect(written.toString()).toBe("build is green\n");
		});

		it("sends each line typed as something The Operator said", async () => {
			input.write("run the tests\n");

			expect(await listen(address)).toBe("run the tests");
		});

		it("sends lines in the order they were typed", async () => {
			input.write("first\nsecond\n");
			const heard = [await listen(address), await listen(address)];

			expect(heard).toEqual(["first", "second"]);
		});

		it("does not send empty lines", async () => {
			input.write("\n  \nreal\n");

			expect(await listen(address)).toBe("real");
		});

		it("finishes when input ends", async () => {
			input.end();

			await expect(chatting).resolves.toBeUndefined();
		});

		it("sends what was typed before input ended", async () => {
			input.end("last words\n");
			await chatting;

			expect(await listen(address)).toBe("last words");
		});
	});

	describe("when the server restarts", () => {
		beforeEach(() => {
			chatting = chat(address, input, output);
		});

		async function restart() {
			const port = (server.address() as AddressInfo).port;
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
			server = await startServer({ port, holdMilliseconds: 20 });
		}

		it("still writes what the agent says", async () => {
			await say(address, "before");
			await once(output, "data");
			await restart();
			// The retry covers a test artifact, not a bug in `say`. A long-lived
			// process saying right after a restart can reuse a pooled connection to
			// the old server and fail once. `hud say` is one process per call, so it
			// never does. Don't remove this, and don't read it as proof `say` is
			// safe straight after a restart.
			await vi.waitFor(() => say(address, "after"));
			const [written] = await once(output, "data");

			expect(written.toString()).toBe("after\n");
		});
	});

	describe("when the server is down while input ends", () => {
		let finished: boolean;
		let port: number;

		beforeEach(async () => {
			finished = false;
			port = (server.address() as AddressInfo).port;
			chatting = chat(address, input, output);
			await say(address, "before");
			await once(output, "data");
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
			chatting.then(() => {
				finished = true;
			});
		});

		afterEach(() => {
			vi.restoreAllMocks();
		});

		it("delivers the lines typed meanwhile, in order and once each, then finishes", async () => {
			const attempts = vi.spyOn(globalThis, "fetch");
			input.end("first\nsecond\n");
			await vi.waitFor(() => expect(postAttempts(attempts)).toBeGreaterThan(1));
			const finishedWhileDown = finished;
			server = await startServer({ port, holdMilliseconds: 20 });
			// A pooled connection to the old server can fail one call, as above.
			const heard = [
				await vi.waitFor(() => listen(address)),
				await vi.waitFor(() => listen(address)),
			];
			await chatting;

			expect([finishedWhileDown, heard, await nothingMore()]).toEqual([
				false,
				["first", "second"],
				204,
			]);
		});

		function postAttempts(attempts: { mock: { calls: unknown[][] } }) {
			return attempts.mock.calls.filter(
				([url, options]) =>
					String(url).includes(fromOperatorPath) &&
					(options as RequestInit | undefined)?.method === "POST",
			).length;
		}

		async function nothingMore() {
			const response = await fetch(`${address}${fromOperatorPath}`, {
				headers: { [clientHeader]: "test" },
			});
			return response.status;
		}
	});

	describe("without a server running", () => {
		beforeEach(
			() =>
				new Promise((resolve) => {
					server.close(resolve);
				}),
		);

		it("says to start `hud serve`", async () => {
			chatting = chat(address, input, output);

			await expect(chatting).rejects.toThrow(/Is `hud serve` running\?/);
		});
	});
});
