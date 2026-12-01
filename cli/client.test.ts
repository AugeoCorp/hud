// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listen, say } from "./client.ts";
import {
	clientHeader,
	fromOperatorPath,
	type SpokenMessage,
	toOperatorPath,
} from "./protocol.ts";
import { startServer } from "./server.ts";

describe("client", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;
	let standIns: ReturnType<typeof createServer>[];

	beforeEach(async () => {
		standIns = [];
		server = await startServer({ port: 0, holdMilliseconds: 20 });
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterEach(() => {
		server.closeAllConnections();
		server.close();
		standIns.forEach((standIn) => {
			standIn.closeAllConnections();
			standIn.close();
		});
	});

	async function phoneHears() {
		const response = await fetch(`${address}${toOperatorPath}`, {
			headers: { [clientHeader]: "test" },
		});
		return ((await response.json()) as SpokenMessage).text;
	}

	function phoneReports(body: string) {
		return fetch(`${address}${fromOperatorPath}?id=test`, {
			method: "POST",
			body,
			headers: { [clientHeader]: "test" },
		});
	}

	/** Answers each request with the next of `answers`, then the last again. */
	async function standInAnswering(
		answers: { status: number; body?: string }[],
	) {
		const asked: string[] = [];
		const standIn = createServer((request, response) => {
			const { status, body } =
				answers[Math.min(asked.length, answers.length - 1)];
			asked.push(request.url ?? "");
			response.writeHead(status).end(body);
		});
		await new Promise<void>((resolve) =>
			standIn.listen(0, "127.0.0.1", resolve),
		);
		standIns.push(standIn);
		const { port } = standIn.address() as AddressInfo;
		return { address: `http://127.0.0.1:${port}`, asked };
	}

	describe("say()", () => {
		it("leaves the message for the phone", async () => {
			await say(address, "build is green");

			expect(await phoneHears()).toBe("build is green");
		});

		it("fails when the server refuses the request", async () => {
			await expect(say(address, " ")).rejects.toThrow(/answered 400/);
		});
	});

	describe("listen()", () => {
		it("returns what The Operator said before it started waiting", async () => {
			await phoneReports("run the tests");

			expect(await listen(address)).toBe("run the tests");
		});

		it("keeps waiting through empty holds until The Operator speaks", async () => {
			const standIn = await standInAnswering([
				{ status: 204 },
				{ status: 204 },
				{ status: 200, body: "finally" },
			]);

			expect(await listen(standIn.address)).toBe("finally");
			expect(standIn.asked).toHaveLength(3);
		});
	});

	describe("without a server running", () => {
		beforeEach(
			() =>
				new Promise((resolve) => {
					server.close(resolve);
				}),
		);

		it("says to start `hud serve`", async () => {
			await expect(say(address, "hello")).rejects.toThrow(
				/Is `hud serve` running\?/,
			);
		});
	});
});
