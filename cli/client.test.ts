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
import { bearer, testToken } from "./token.test.support.ts";

describe("client", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;
	let standIns: ReturnType<typeof createServer>[];

	beforeEach(async () => {
		standIns = [];
		server = await startServer({
			port: 0,
			holdMilliseconds: 20,
			token: testToken,
		});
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
			headers: { [clientHeader]: "test", authorization: bearer() },
		});
		return ((await response.json()) as SpokenMessage).text;
	}

	function phoneReports(body: string) {
		return fetch(`${address}${fromOperatorPath}?id=test`, {
			method: "POST",
			body,
			headers: { [clientHeader]: "test", authorization: bearer() },
		});
	}

	/** Answers each request with the next of `answers`, then the last again. */
	async function standInAnswering(
		answers: { status: number; body?: string }[],
	) {
		const asked: string[] = [];
		const authorizations: (string | undefined)[] = [];
		const standIn = createServer((request, response) => {
			const { status, body } =
				answers[Math.min(asked.length, answers.length - 1)];
			asked.push(request.url ?? "");
			authorizations.push(request.headers.authorization);
			response.writeHead(status).end(body);
		});
		await new Promise<void>((resolve) =>
			standIn.listen(0, "127.0.0.1", resolve),
		);
		standIns.push(standIn);
		const { port } = standIn.address() as AddressInfo;
		return { address: `http://127.0.0.1:${port}`, asked, authorizations };
	}

	describe("with a token the server doesn't know", () => {
		const wrong = "not-the-token";

		it("makes say() fail plainly", async () => {
			await expect(say(address, wrong, "hello")).rejects.toThrow(
				"`hud serve` didn't accept the token. Restart it if the token file changed since it started.",
			);
		});

		it("makes listen() fail plainly", async () => {
			await expect(listen(address, wrong)).rejects.toThrow(
				/didn't accept the token/,
			);
		});

		it("makes Phone.hear() fail plainly", async () => {
			await expect(new Phone(address, wrong).hear()).rejects.toThrow(
				/didn't accept the token/,
			);
		});

		it("makes Phone.reply() fail plainly", async () => {
			await expect(new Phone(address, wrong).reply("hi")).rejects.toThrow(
				/didn't accept the token/,
			);
		});

		it("leaves the token out of the message", async () => {
			const failure = await say(address, wrong, "hello").catch(
				(error: Error) => error,
			);

			expect((failure as Error).message).not.toContain(wrong);
		});

		it("leaves the token out of the URL it asks for", async () => {
			const standIn = await standInAnswering([{ status: 204 }]);
			await new Phone(standIn.address, wrong).reply("hi");

			expect(standIn.asked.join()).not.toContain(wrong);
		});
	});

	describe("when the server answers 401", () => {
		it("stops Phone.hear() after one request", async () => {
			const standIn = await standInAnswering([{ status: 401 }]);
			await new Phone(standIn.address, testToken).hear().catch(() => {});

			expect(standIn.asked).toHaveLength(1);
		});

		it("stops Phone.hear() even after the server had answered", async () => {
			const standIn = await standInAnswering([
				{ status: 204 },
				{ status: 401 },
				{ status: 200, body: "{}" },
			]);
			await new Phone(standIn.address, testToken).hear().catch(() => {});

			expect(standIn.asked).toHaveLength(2);
		});

		it("stops Phone.reply() after one request", async () => {
			const standIn = await standInAnswering([{ status: 401 }]);
			await new Phone(standIn.address, testToken).reply("hi").catch(() => {});

			expect(standIn.asked).toHaveLength(1);
		});

		it("stops listen() after one request", async () => {
			const standIn = await standInAnswering([{ status: 401 }]);
			await listen(standIn.address, testToken).catch(() => {});

			expect(standIn.asked).toHaveLength(1);
		});
	});

	describe("each request", () => {
		const presented = `Bearer ${testToken}`;

		it("carries the token from say()", async () => {
			const standIn = await standInAnswering([{ status: 204 }]);
			await say(standIn.address, testToken, "hello");

			expect(standIn.authorizations).toEqual([presented]);
		});

		it("carries the token from listen()", async () => {
			const standIn = await standInAnswering([{ status: 200, body: "hi" }]);
			await listen(standIn.address, testToken);

			expect(standIn.authorizations).toEqual([presented]);
		});

		it("carries the token from Phone.hear()", async () => {
			const spoken: SpokenMessage = { server: "s", number: 1, text: "hi" };
			const standIn = await standInAnswering([
				{ status: 200, body: JSON.stringify(spoken) },
			]);
			await new Phone(standIn.address, testToken).hear();

			expect(standIn.authorizations).toEqual([presented]);
		});

		it("carries the token from Phone.reply()", async () => {
			const standIn = await standInAnswering([{ status: 204 }]);
			await new Phone(standIn.address, testToken).reply("hi");

			expect(standIn.authorizations).toEqual([presented]);
		});
	});

	describe("say()", () => {
		it("leaves the message for the phone", async () => {
			await say(address, testToken, "build is green");

			expect(await phoneHears()).toBe("build is green");
		});

		it("fails when the server refuses the request", async () => {
			await expect(say(address, testToken, " ")).rejects.toThrow(
				/answered 400/,
			);
		});
	});

	describe("listen()", () => {
		it("returns what The Operator said before it started waiting", async () => {
			await phoneReports("run the tests");

			expect(await listen(address, testToken)).toBe("run the tests");
		});

		it("keeps waiting through empty holds until The Operator speaks", async () => {
			const standIn = await standInAnswering([
				{ status: 204 },
				{ status: 204 },
				{ status: 200, body: "finally" },
			]);

			expect(await listen(standIn.address, testToken)).toBe("finally");
			expect(standIn.asked).toHaveLength(3);
		});
	});

	describe("Phone", () => {
		let phone: Phone;

		beforeEach(() => {
			phone = new Phone(address, testToken);
		});

		describe("hear()", () => {
			it("returns what the agent said", async () => {
				await say(address, testToken, "build is green");

				expect(await phone.hear()).toBe("build is green");
			});

			it("returns messages in the order they were said", async () => {
				await say(address, testToken, "one");
				await say(address, testToken, "two");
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

				expect(await new Phone(standIn.address, testToken).hear()).toBe(
					"finally",
				);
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

				expect(await listen(address, testToken)).toBe("run the tests");
			});
		});

		describe("when hud serve restarts", () => {
			let port: number;

			async function restart() {
				server.closeAllConnections();
				await new Promise((resolve) => server.close(resolve));
				server = await startServer({
					port,
					holdMilliseconds: 20,
					token: testToken,
				});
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
				return vi.waitFor(() => say(address, testToken, message));
			}

			it("hears the new server's first message though its cursor is ahead", async () => {
				await say(address, testToken, "one");
				await say(address, testToken, "two");
				await phone.hear();
				await phone.hear();
				await restart();
				await sayOnceServerIsBack("after the restart");

				expect(await phone.hear()).toBe("after the restart");
			});

			it("carries on waiting through the restart", async () => {
				await say(address, testToken, "before");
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
					testToken,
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
			await expect(say(address, testToken, "hello")).rejects.toThrow(
				/Is `hud serve` running\?/,
			);
		});
	});
});
