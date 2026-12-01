import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { text } from "node:stream/consumers";

import { Mailbox } from "./mailbox.ts";
import { clientHeader, fromOperatorPath, toOperatorPath } from "./protocol.ts";

/**
 * Holds what the agent and The Operator say to each other until the other side
 * asks for it. POST a message to a path to leave it; GET the path to wait for
 * the next one. A GET answers 204 after `holdMilliseconds` with nothing to
 * give, and the caller asks again.
 */
export function startServer({
	port,
	holdMilliseconds,
}: {
	port: number;
	holdMilliseconds: number;
}): Promise<Server> {
	const mailboxes: Record<string, Mailbox> = {
		[toOperatorPath]: new Mailbox(),
		[fromOperatorPath]: new Mailbox(),
	};

	async function handle(request: IncomingMessage, response: ServerResponse) {
		const mailbox = mailboxes[request.url ?? ""];
		if (!mailbox) {
			return respond(response, 404);
		}
		if (request.headers[clientHeader] === undefined) {
			return respond(response, 403, `Send the ${clientHeader} header.`);
		}
		if (request.method === "POST") {
			const body = await text(request).catch(() => undefined);
			if (body === undefined) {
				return; // The sender hung up mid-body; there is nobody to answer.
			}
			const message = body.trim();
			if (!message) {
				return respond(response, 400, "The message is empty.");
			}
			mailbox.put(message);
			return respond(response, 204);
		}
		if (request.method === "GET") {
			const disconnected = new AbortController();
			response.on("close", () => disconnected.abort());
			const message = await mailbox.take(
				AbortSignal.any([
					disconnected.signal,
					AbortSignal.timeout(holdMilliseconds),
				]),
			);
			return message === undefined
				? respond(response, 204)
				: respond(response, 200, message);
		}
		respond(response, 405);
	}

	const server = createServer(handle);
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => resolve(server));
	});
}

function respond(response: ServerResponse, status: number, body?: string) {
	response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
	response.end(body);
}
