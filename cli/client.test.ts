// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listen, Phone, say } from "./client.ts";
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

	describe("Phone", () => {
		let phone: Phone;

		beforeEach(() => {
			phone = new Phone(address);
		});

		describe("hear()", () => {
			it("returns what the agent said", async () => {
				await say(address, "build is green");

				expect(await phone.hear()).toBe("build is green");
			});

			it("returns messages in the order they were said", async () => {
				await say(address, "one");
				await say(address, "two");
				const heard = [await phone.hear(), await phone.hear()];

				expect(heard).toEqual(["one", "two"]);
			});

			it("keeps waiting through empty holds until the agent speaks", async () => {
				const spoken: SpokenMessage = {
					server: "stand-in",
					number: 1,
					text: "finally",
				};
				const standIn = await standInAnswering([
					{ status: 204 },
					{ status: 204 },
					{ status: 200, body: JSON.stringify(spoken) },
				]);

				expect(await new Phone(standIn.address).hear()).toBe("finally");
				expect(standIn.asked).toHaveLength(3);
			});

			it("returns undefined when the signal aborts", async () => {
				const controller = new AbortController();
				const hearing = phone.hear(controller.signal);
				controller.abort();

				expect(await hearing).toBeUndefined();
			});
		});

		describe("reply()", () => {
			it("leaves what The Operator said for the agent", async () => {
				await phone.reply("run the tests");

				expect(await listen(address)).toBe("run the tests");
			});
		});

		describe("when hud serve restarts", () => {
			let port: number;

			async function restart() {
				server.closeAllConnections();
				await new Promise((resolve) => server.close(resolve));
				server = await startServer({ port, holdMilliseconds: 20 });
			}

			beforeEach(() => {
				port = (server.address() as AddressInfo).port;
			});

			// The retry covers a test artifact, not a bug in `say`. A long-lived
			// process saying right after a restart can reuse a pooled connection to
			// the old server and fail once. `hud say` is one process per call, so it
			// never does. Don't remove this, and don't read it as proof `say` is
			// safe straight after a restart.
			function sayOnceServerIsBack(message: string) {
				return vi.waitFor(() => say(address, message));
			}

			it("hears the new server's first message though its cursor is ahead", async () => {
				await say(address, "one");
				await say(address, "two");
				await phone.hear();
				await phone.hear();
				await restart();
				await sayOnceServerIsBack("after the restart");

				expect(await phone.hear()).toBe("after the restart");
			});

			it("carries on waiting through the restart", async () => {
				await say(address, "before");
				await phone.hear();
				const hearing = phone.hear();
				await restart();
				await sayOnceServerIsBack("after");

				expect(await hearing).toBe("after");
			});
		});

		describe("when an answer to a reply is lost", () => {
			let idsHeard: (string | null)[];
			let lying: ReturnType<typeof createServer>;

			// Hears every reply, but never answers the second one it hears: it
			// drops the connection after reading the whole message.
			beforeEach(async () => {
				idsHeard = [];
				lying = createServer((request, response) => {
					const url = new URL(request.url ?? "", "http://127.0.0.1");
					idsHeard.push(url.searchParams.get("id"));
					request.resume();
					request.on("end", () => {
						if (idsHeard.length === 2) {
							request.socket.destroy();
						} else {
							response.writeHead(204).end();
						}
					});
				});
				await new Promise<void>((resolve) =>
					lying.listen(0, "127.0.0.1", resolve),
				);
			});

			afterEach(() => {
				lying.closeAllConnections();
				lying.close();
			});

			it("sends it again with the same id", async () => {
				const lost = new Phone(
					`http://127.0.0.1:${(lying.address() as AddressInfo).port}`,
				);
				await lost.reply("reaches the server");
				await lost.reply("answer is lost");

				const [idOfFirst, idOfLost, idOfResend] = idsHeard;
				expect(idsHeard).toHaveLength(3);
				expect(idOfResend).toBe(idOfLost);
				expect(idOfLost).not.toBe(idOfFirst);
			});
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
