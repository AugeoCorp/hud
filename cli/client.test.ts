// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listen, say } from "./client.ts";
import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";

describe("client", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;

	beforeEach(async () => {
		server = await startServer({ port: 0, holdMilliseconds: 20 });
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterEach(() => {
		server.closeAllConnections();
		server.close();
	});

	function phoneGets(path: string) {
		return fetch(`${address}${path}`, { headers: { [clientHeader]: "test" } });
	}

	function phonePosts(path: string, body: string) {
		return fetch(`${address}${path}`, {
			method: "POST",
			body,
			headers: { [clientHeader]: "test" },
		});
	}

	describe("say()", () => {
		it("leaves the message for the phone", async () => {
			await say(address, "build is green");
			const response = await phoneGets(toOperatorPath);

			expect(await response.text()).toBe("build is green");
		});

		it("fails when the message is empty", async () => {
			await expect(say(address, " ")).rejects.toThrow(/answered 400/);
		});
	});

	describe("listen()", () => {
		it("returns what The Operator said before it started waiting", async () => {
			await phonePosts(fromOperatorPath, "run the tests");

			expect(await listen(address)).toBe("run the tests");
		});

		it("keeps waiting through empty holds until The Operator speaks", async () => {
			const heard = listen(address);
			await new Promise((resolve) => setTimeout(resolve, 100));
			await phonePosts(fromOperatorPath, "finally");

			expect(await heard).toBe("finally");
		});
	});

	describe("without a server running", () => {
		beforeEach(
			() =>
				new Promise((resolve) => {
					server.close(resolve);
				}),
		);

		it("says to start `hud serve` when saying", async () => {
			await expect(say(address, "hello")).rejects.toThrow(
				/Is `hud serve` running\?/,
			);
		});

		it("says to start `hud serve` when listening", async () => {
			await expect(listen(address)).rejects.toThrow(/Is `hud serve` running\?/);
		});
	});
});
