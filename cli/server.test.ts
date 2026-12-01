// @vitest-environment node
import { type AddressInfo, connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";
import { startServer } from "./server.ts";

describe("startServer()", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let address: string;

	async function start(holdMilliseconds: number) {
		server = await startServer({ port: 0, holdMilliseconds });
		address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}

	function call(path: string, options: RequestInit = {}) {
		return fetch(`${address}${path}`, {
			headers: { [clientHeader]: "test" },
			...options,
		});
	}

	function post(path: string, body: string) {
		return call(path, { method: "POST", body });
	}

	function dropPostPartway(path: string) {
		const { port } = server.address() as AddressInfo;
		return new Promise<void>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\n${clientHeader}: test\r\n` +
						"Content-Length: 100\r\n\r\nhello",
				);
				setTimeout(() => socket.destroy(), 20);
			});
			socket.on("error", () => undefined);
			socket.on("close", () => resolve());
		});
	}

	afterEach(() => {
		server.closeAllConnections();
		server.close();
	});

	describe("with a short hold", () => {
		beforeEach(() => start(50));

		it("gives a GET the message posted before it asked", async () => {
			await post(toOperatorPath, "hello");
			const response = await call(toOperatorPath);

			expect(await response.text()).toBe("hello");
		});

		it("answers a POST with 204", async () => {
			const response = await post(toOperatorPath, "hello");

			expect(response.status).toBe(204);
		});

		it("answers a GET with 204 when nothing arrives within the hold", async () => {
			const response = await call(toOperatorPath);

			expect(response.status).toBe(204);
		});

		it("trims whitespace around a message", async () => {
			await post(fromOperatorPath, "  spoken words\n");
			const response = await call(fromOperatorPath);

			expect(await response.text()).toBe("spoken words");
		});

		it("keeps the two directions apart", async () => {
			await post(toOperatorPath, "for the phone");
			const response = await call(fromOperatorPath);

			expect(response.status).toBe(204);
		});

		it("rejects an empty message with 400", async () => {
			const response = await post(fromOperatorPath, "  \n");

			expect(response.status).toBe(400);
		});

		it("rejects a request without the client header with 403", async () => {
			const response = await fetch(`${address}${toOperatorPath}`);

			expect(response.status).toBe(403);
		});

		it("does not keep a message posted without the client header", async () => {
			await fetch(`${address}${fromOperatorPath}`, {
				method: "POST",
				body: "from a web page",
			});
			const response = await call(fromOperatorPath);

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
			const response = await post(toOperatorPath, "after");

			expect(response.status).toBe(204);
		});
	});

	describe("with a long hold", () => {
		beforeEach(() => start(10_000));

		it("does not lose a message to a GET that gave up", async () => {
			await call(toOperatorPath, { signal: AbortSignal.timeout(20) }).catch(
				() => undefined,
			);
			await post(toOperatorPath, "after");
			const response = await call(toOperatorPath);

			expect(await response.text()).toBe("after");
		});

		it("gives a waiting GET the message posted while it waits", async () => {
			const waiting = call(fromOperatorPath);
			await post(fromOperatorPath, "hello");

			expect(await (await waiting).text()).toBe("hello");
		});
	});

	describe("when the port is already in use", () => {
		beforeEach(() => start(50));

		it("fails to start", async () => {
			const port = (server.address() as AddressInfo).port;

			await expect(startServer({ port, holdMilliseconds: 50 })).rejects.toThrow(
				/EADDRINUSE/,
			);
		});
	});
});
