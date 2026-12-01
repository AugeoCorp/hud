// @vitest-environment node
import { type AddressInfo, connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	clientHeader,
	fromOperatorPath,
	maxMessageBytes,
	type SpokenMessage,
	toOperatorPath,
} from "./protocol.ts";
import { startServer } from "./server.ts";
import { bearer, testToken } from "./token.test.support.ts";

describe("startServer()", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;

	async function start(holdMilliseconds: number, host?: string) {
		server = await startServer({
			port: 0,
			holdMilliseconds,
			token: testToken,
			host,
		});
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}

	function stop() {
		server.closeAllConnections();
		server.close();
	}

	function call(path: string, options: RequestInit = {}) {
		return fetch(`${address}${path}`, {
			headers: { [clientHeader]: "test", authorization: bearer() },
			...options,
		});
	}

	function post(path: string, body: string) {
		return call(path, { method: "POST", body });
	}

	/** The agent speaks to The Operator. */
	function say(message: string) {
		return post(toOperatorPath, message);
	}

	/** The phone asks for what comes after `after` from `server`. */
	function hear(query = "") {
		return call(`${toOperatorPath}${query}`);
	}

	/** The phone reports something The Operator said. */
	function report(message: string, id = "message-1") {
		return post(`${fromOperatorPath}?id=${id}`, message);
	}

	/** The agent waits for The Operator. */
	function listen() {
		return call(fromOperatorPath);
	}

	async function heard(query = "") {
		return (await (await hear(query)).json()) as SpokenMessage;
	}

	function dropPostPartway(path: string) {
		const { port } = server.address() as AddressInfo;
		return new Promise<void>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\nauthorization: ${bearer()}\r\n` +
						"Content-Length: 100\r\n\r\nhello",
				);
				setTimeout(() => socket.destroy(), 20);
			});
			socket.on("error", () => undefined);
			socket.on("close", () => resolve());
		});
	}

	/** Sends one request line as is, and returns the status line it gets back. */
	function sendRaw(requestLine: string, authorization?: string) {
		const { port } = server.address() as AddressInfo;
		return new Promise<string>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`${requestLine}\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\n${authorization ? `authorization: ${authorization}\r\n` : ""}Connection: close\r\n\r\n`,
				);
			});
			let received = "";
			socket.on("data", (chunk) => {
				received += chunk.toString();
			});
			socket.on("error", () => undefined);
			socket.on("close", () => resolve(received.split("\r\n")[0]));
		});
	}

	/** Asks for `path`, then dies before reading any answer. */
	function askAndDie(path: string) {
		const { port } = server.address() as AddressInfo;
		return new Promise<{ die: () => Promise<void> }>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\nauthorization: ${bearer()}\r\n\r\n`,
					() =>
						resolve({
							die: () =>
								new Promise<void>((closed) => {
									socket.once("close", () => closed());
									socket.destroy();
								}),
						}),
				);
			});
			socket.on("error", () => undefined);
		});
	}

	/** Sends `request` as it is and gives back whatever the server answers. */
	function rawRequest(request: string) {
		const { port } = server.address() as AddressInfo;
		return new Promise<string>((resolve) => {
			let answer = "";
			const socket = connect(port, "127.0.0.1", () => socket.write(request));
			socket.on("data", (chunk) => {
				answer += chunk;
				socket.destroy();
			});
			socket.on("error", () => undefined);
			socket.on("close", () => resolve(answer));
		});
	}

	/** Sends a POST claiming a huge body, and counts what the server takes. */
	function bytesSentBeforeRefused() {
		const { port } = server.address() as AddressInfo;
		const chunk = Buffer.alloc(64 * 1024, "x");
		const giveUpAt = 512 * 1024 * 1024;
		return new Promise<number>((resolve) => {
			let sent = 0;
			let closed = false;
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`POST ${toOperatorPath} HTTP/1.1\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\nauthorization: ${bearer()}\r\n` +
						`Content-Length: ${giveUpAt}\r\n\r\n`,
				);
				pump();
			});

			function pump() {
				while (!closed && sent < giveUpAt) {
					sent += chunk.length;
					if (!socket.write(chunk)) {
						socket.once("drain", pump);
						return;
					}
				}
				socket.destroy();
			}

			socket.on("error", () => undefined);
			socket.on("close", () => {
				closed = true;
				resolve(sent);
			});
		});
	}

	afterEach(stop);

	describe("with a short hold", () => {
		beforeEach(() => start(50));

		describe("when the agent speaks", () => {
			it("answers the agent with 204", async () => {
				const response = await say("hello");

				expect(response.status).toBe(204);
			});

			it("gives the phone the message with its server id and number", async () => {
				await say("hello");
				const spoken = await heard();

				expect(spoken).toEqual({
					server: expect.any(String),
					number: 1,
					text: "hello",
				});
			});

			it("trims whitespace around a message", async () => {
				await say("  spoken words\n");

				expect((await heard()).text).toBe("spoken words");
			});

			it("rejects an empty message with 400", async () => {
				const response = await say("  \n");

				expect(response.status).toBe(400);
			});
		});

		describe("when the phone asks past a message", () => {
			it("answers 204 when nothing newer has been said", async () => {
				await say("hello");
				const { server: serverId } = await heard();
				const response = await hear(`?server=${serverId}&after=1`);

				expect(response.status).toBe(204);
			});
		});

		describe("when the phone sends a cursor that makes no sense", () => {
			it("rejects a cursor from the future with 400", async () => {
				await say("hello");
				const { server: serverId } = await heard();
				const response = await hear(`?server=${serverId}&after=5`);

				expect(response.status).toBe(400);
			});

			it.each([
				"abc",
				"-1",
				"1".repeat(16),
			])("rejects after=%s with 400", async (after) => {
				const response = await hear(`?after=${after}`);

				expect(response.status).toBe(400);
			});
		});

		describe("when the server restarted since the phone's last answer", () => {
			let staleQuery: string;
			let oldServer: string;

			beforeEach(async () => {
				await say("before the restart");
				const spoken = await heard();
				oldServer = spoken.server;
				const number = spoken.number;
				staleQuery = `?server=${oldServer}&after=${number}`;
				stop();
				await start(50);
			});

			it("gives the phone the first message again despite its cursor", async () => {
				await say("after the restart");

				expect(await heard(staleQuery)).toMatchObject({
					number: 1,
					text: "after the restart",
				});
			});

			it("tells the phone it is a new server", async () => {
				await say("after the restart");
				const { server: newServer } = await heard(staleQuery);

				expect(newServer).not.toBe(oldServer);
			});

			it("does not reject a cursor ahead of the new numbers", async () => {
				const response = await hear(staleQuery);

				expect(response.status).toBe(204);
			});
		});

		describe("when the phone reports something The Operator said", () => {
			it("gives it to the agent", async () => {
				await report("run the tests");

				expect(await (await listen()).text()).toBe("run the tests");
			});

			it("answers the phone with 204", async () => {
				const response = await report("run the tests");

				expect(response.status).toBe(204);
			});

			it("rejects a message without an id with 400", async () => {
				const response = await post(fromOperatorPath, "hello");

				expect(response.status).toBe(400);
			});

			it.each([
				"has space",
				"semi;colon",
				"x".repeat(65),
			])("rejects the id %s with 400", async (id) => {
				const response = await report("hello", encodeURIComponent(id));

				expect(response.status).toBe(400);
			});

			it("does not keep a message that was rejected", async () => {
				await post(fromOperatorPath, "hello");
				const response = await listen();

				expect(response.status).toBe(204);
			});
		});

		describe("when the phone reports the same id twice", () => {
			beforeEach(async () => {
				await report("run the tests", "same-id");
			});

			it("answers the repeat with 204", async () => {
				const response = await report("run the tests", "same-id");

				expect(response.status).toBe(204);
			});

			it("gives the agent the message once", async () => {
				await report("run the tests", "same-id");
				await listen();
				const response = await listen();

				expect(response.status).toBe(204);
			});

			it("does not give the agent a repeat that arrives after it was heard", async () => {
				await listen();
				const response = await report("run the tests", "same-id");
				const next = await listen();

				expect([response.status, next.status]).toEqual([204, 204]);
			});

			it("takes a different id as a new message", async () => {
				await report("again", "other-id");
				await listen();

				expect(await (await listen()).text()).toBe("again");
			});
		});

		it("answers an agent's GET with 204 when nothing arrives within the hold", async () => {
			const response = await listen();

			expect(response.status).toBe(204);
		});

		it("keeps the two directions apart", async () => {
			await say("for the phone");
			const response = await listen();

			expect(response.status).toBe(204);
		});

		it("rejects a request without the client header with 403", async () => {
			const response = await fetch(`${address}${toOperatorPath}`, {
				headers: { authorization: bearer() },
			});

			expect(response.status).toBe(403);
		});

		it("does not keep a message posted without the client header", async () => {
			await fetch(`${address}${fromOperatorPath}?id=abc`, {
				method: "POST",
				body: "from a web page",
				headers: { authorization: bearer() },
			});
			const response = await listen();

			expect(response.status).toBe(204);
		});

		describe("without a valid token", () => {
			const refused: [string, HeadersInit][] = [
				["no Authorization header", {}],
				["a wrong token", { authorization: bearer("wrong") }],
				[
					"only the start of the token",
					{ authorization: bearer("test-token") },
				],
				[
					"the token with more after it",
					{ authorization: bearer(`${testToken}x`) },
				],
				["an empty token", { authorization: "Bearer " }],
				["the token without a scheme", { authorization: testToken }],
				["another scheme", { authorization: `Basic ${testToken}` }],
				["the token in the wrong header", { "x-hud-token": testToken }],
			];

			function callWith(headers: HeadersInit, path = toOperatorPath) {
				return fetch(`${address}${path}`, {
					headers: { [clientHeader]: "test", ...headers },
				});
			}

			it.each(refused)("answers 401 for %s", async (_name, headers) => {
				const response = await callWith(headers);

				expect(response.status).toBe(401);
			});

			it("does not keep what a stranger says to the phone", async () => {
				await fetch(`${address}${toOperatorPath}`, {
					method: "POST",
					body: "from a stranger",
					headers: { [clientHeader]: "test" },
				});
				const response = await hear();

				expect(response.status).toBe(204);
			});

			it("does not keep what a stranger says as The Operator", async () => {
				await fetch(`${address}${fromOperatorPath}?id=abc`, {
					method: "POST",
					body: "from a stranger",
					headers: { [clientHeader]: "test", authorization: bearer("wrong") },
				});
				const response = await listen();

				expect(response.status).toBe(204);
			});

			it("answers 401 for an unknown path, so paths are not given away", async () => {
				const response = await callWith({}, "/elsewhere");

				expect(response.status).toBe(401);
			});

			it("answers 401 before asking for the client header", async () => {
				const response = await fetch(`${address}${toOperatorPath}`);

				expect(response.status).toBe(401);
			});

			it("does not put the token in the answer to a near miss", async () => {
				const response = await callWith({
					authorization: bearer(testToken.slice(0, -1)),
				});

				expect(await response.text()).not.toContain(testToken);
			});

			it("asks for a bearer token, as a 401 must", async () => {
				const response = await callWith({});

				expect(response.headers.get("www-authenticate")).toBe("Bearer");
			});

			describe.each(["OPTIONS", "HEAD"])("for %s", (method) => {
				it("answers 401", async () => {
					const response = await fetch(`${address}${toOperatorPath}`, {
						method,
					});

					expect(response.status).toBe(401);
				});

				it("sends no CORS headers, so a web page can't use it", async () => {
					const response = await fetch(`${address}${toOperatorPath}`, {
						method,
						headers: {
							origin: "https://example.com",
							"access-control-request-method": "POST",
						},
					});

					expect(
						[...response.headers.keys()].filter((name) =>
							name.startsWith("access-control-"),
						),
					).toEqual([]);
				});
			});

			it("answers 401 when the wrong token comes first of two Authorization headers", async () => {
				const response = await rawRequest(
					`GET ${toOperatorPath} HTTP/1.1\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\n` +
						`authorization: ${bearer("wrong")}\r\nauthorization: ${bearer()}\r\n\r\n`,
				);

				expect(response).toMatch(/^HTTP\/1\.1 401 /);
			});
		});

		it("takes the scheme in any case", async () => {
			const response = await call(fromOperatorPath, {
				headers: {
					[clientHeader]: "test",
					authorization: `bearer ${testToken}`,
				},
			});

			expect(response.status).toBe(204);
		});

		it("answers an unknown path with 404", async () => {
			const response = await call("/elsewhere");

			expect(response.status).toBe(404);
		});

		it("answers an unsupported method with 405", async () => {
			const response = await call(toOperatorPath, { method: "DELETE" });

			expect(response.status).toBe(405);
		});

		it("keeps serving after a POST drops partway through its body", async () => {
			await dropPostPartway(toOperatorPath);
			const response = await say("after");

			expect(response.status).toBe(204);
		});

		it("answers a request target that is not a URL with 401 when there is no token", async () => {
			const status = await sendRaw("GET //[ HTTP/1.1");

			expect(status).toBe("HTTP/1.1 401 Unauthorized");
		});

		it("answers a request target that is not a URL with 400 when there is a token, and keeps serving", async () => {
			const status = await sendRaw("GET //[ HTTP/1.1", bearer());
			const response = await say("after");

			expect([status, response.status]).toEqual([
				"HTTP/1.1 400 Bad Request",
				204,
			]);
		});
	});

	describe("with a message at the limit", () => {
		beforeEach(() => start(50));

		it("keeps a message of exactly the limit", async () => {
			await say("x".repeat(maxMessageBytes));

			expect((await heard()).text).toHaveLength(maxMessageBytes);
		});

		it("answers 413 for a message one byte over", async () => {
			const response = await say("x".repeat(maxMessageBytes + 1));

			expect(response.status).toBe(413);
		});

		it("answers 413 on the phone's side as well", async () => {
			const response = await report("x".repeat(maxMessageBytes + 1));

			expect(response.status).toBe(413);
		});

		it("does not keep a message that was too large", async () => {
			await say("x".repeat(maxMessageBytes + 1));
			const response = await hear();

			expect(response.status).toBe(204);
		});

		it("counts bytes, not characters", async () => {
			const response = await say("é".repeat(maxMessageBytes / 2 + 1));

			expect(response.status).toBe(413);
		});

		it("closes the connection after a 413", async () => {
			const response = await say("x".repeat(maxMessageBytes + 1));

			expect(response.headers.get("connection")).toBe("close");
		});

		it("stops taking a body that never ends", async () => {
			const sent = await bytesSentBeforeRefused();

			// What the two sockets' buffers hold is all it takes; 32 MB is far
			// below the 512 MB the sender offers.
			expect(sent).toBeLessThan(32 * 1024 * 1024);
		});

		it("keeps serving afterwards", async () => {
			await say("x".repeat(maxMessageBytes + 1));
			const response = await say("small");

			expect(response.status).toBe(204);
		});
	});

	describe("with a long hold", () => {
		beforeEach(() => start(10_000));

		it("does not lose a message to a GET that gave up", async () => {
			await call(toOperatorPath, { signal: AbortSignal.timeout(20) }).catch(
				() => undefined,
			);
			await say("after");

			expect((await heard()).text).toBe("after");
		});

		it("gives a waiting phone the message the agent says while it waits", async () => {
			const waiting = hear();
			await say("hello");

			expect(((await (await waiting).json()) as SpokenMessage).text).toBe(
				"hello",
			);
		});

		it("gives a waiting agent the message the phone reports while it waits", async () => {
			const waiting = listen();
			await report("hello");

			expect(await (await waiting).text()).toBe("hello");
		});

		describe("when the phone dies before the answer reaches it", () => {
			it("gives the same message to the next ask", async () => {
				const asking = await askAndDie(toOperatorPath);
				await say("hello");
				await asking.die();

				expect(await heard()).toMatchObject({ number: 1, text: "hello" });
			});
		});

		describe("when the agent hangs up before its answer goes out", () => {
			beforeEach(() => {
				let stalled = false;
				server.on("request", (request) => {
					if (request.method === "GET" && !stalled) {
						stalled = true;
						// Nothing written to this listener reaches the wire, as when it
						// hangs up before the server's answer is on its way.
						request.socket.write = () => true;
					}
				});
			});

			it("gives the message to the next listener", async () => {
				const listening = await askAndDie(fromOperatorPath);
				await report("hello");
				await listening.die();

				expect(await (await listen()).text()).toBe("hello");
			});
		});
	});

	describe("where it listens", () => {
		it("is loopback only, unless told otherwise", async () => {
			await start(50);

			expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
		});

		it("is the address it is given", async () => {
			await start(50, "0.0.0.0");

			expect((server.address() as AddressInfo).address).toBe("0.0.0.0");
		});
	});

	describe("when the port is already in use", () => {
		beforeEach(() => start(50));

		it("fails to start", async () => {
			const port = (server.address() as AddressInfo).port;

			await expect(
				startServer({ port, holdMilliseconds: 50, token: testToken }),
			).rejects.toThrow(/EADDRINUSE/);
		});
	});
});
