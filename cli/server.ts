import { randomUUID } from "node:crypto";
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { finished } from "node:stream";
import { text } from "node:stream/consumers";

import { Mailbox } from "./mailbox.ts";
import { Outbox } from "./outbox.ts";
import {
	afterParameter,
	clientHeader,
	fromOperatorPath,
	idParameter,
	type SpokenMessage,
	serverParameter,
	toOperatorPath,
} from "./protocol.ts";

const validId = /^[A-Za-z0-9-]{1,64}$/;
const validNumber = /^\d{1,15}$/;

/**
 * Holds what the agent and The Operator say to each other until the other side
 * asks for it. The agent POSTs to `/to-operator` and GETs `/from-operator`.
 * The phone's side survives dropped connections: it GETs `/to-operator` with
 * the number of the last message it received, and POSTs `/from-operator` with
 * an id of its choosing, which makes a repeated POST harmless. A GET answers
 * 204 after `holdMilliseconds` with nothing to give, and the caller asks again.
 *
 * Numbers start over when `hud serve` restarts, so every answer to the phone
 * carries a `server` id, new on each start. A cursor from another server id
 * counts as no cursor, and the phone starts again from the first message.
 */
export function startServer({
	port,
	holdMilliseconds,
}: {
	port: number;
	holdMilliseconds: number;
}): Promise<Server> {
	const serverId = randomUUID();
	const outbox = new Outbox();
	const inbox = new Mailbox();
	const acceptedIds = new Set<string>();

	const routes: Record<
		string,
		(request: IncomingMessage, response: ServerResponse) => Promise<void>
	> = {
		[`POST ${toOperatorPath}`]: async (request, response) => {
			const message = await readMessage(request, response);
			if (message !== undefined) {
				outbox.put(message);
				respond(response, 204);
			}
		},
		[`GET ${toOperatorPath}`]: async (request, response) => {
			const parameters = parametersOf(request);
			const after = readCursor(parameters, serverId);
			if (after === undefined || after > outbox.lastNumber) {
				return respond(response, 400, "The cursor is not one I issued.");
			}
			const message = await outbox.next(
				after,
				holdSignal(response, holdMilliseconds),
			);
			if (message === undefined) {
				return respond(response, 204);
			}
			const spoken: SpokenMessage = { server: serverId, ...message };
			respond(response, 200, JSON.stringify(spoken), "application/json");
		},
		[`POST ${fromOperatorPath}`]: async (request, response) => {
			const id = parametersOf(request).get(idParameter) ?? "";
			if (!validId.test(id)) {
				return respond(
					response,
					400,
					`Send ${idParameter} as 1 to 64 letters, digits or hyphens.`,
				);
			}
			const message = await readMessage(request, response);
			if (message === undefined) {
				return;
			}
			if (!acceptedIds.has(id)) {
				acceptedIds.add(id);
				inbox.put(message);
			}
			respond(response, 204);
		},
		[`GET ${fromOperatorPath}`]: async (_request, response) => {
			const message = await inbox.take(holdSignal(response, holdMilliseconds));
			if (message === undefined) {
				return respond(response, 204);
			}
			// The listener can hang up before the server notices. An answer that
			// never finished going out leaves the message for the next listener.
			finished(response, (error) => {
				if (error) {
					inbox.putBack(message);
				}
			});
			respond(response, 200, message);
		},
	};

	function handle(request: IncomingMessage, response: ServerResponse) {
		const path = pathOf(request);
		if (path === undefined) {
			return respond(response, 400, "The request target is not a URL.");
		}
		if (path !== toOperatorPath && path !== fromOperatorPath) {
			return respond(response, 404);
		}
		if (request.headers[clientHeader] === undefined) {
			return respond(response, 403, `Send the ${clientHeader} header.`);
		}
		const route = routes[`${request.method} ${path}`];
		return route ? route(request, response) : respond(response, 405);
	}

	const server = createServer(handle);
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => resolve(server));
	});
}

/** The path asked for, or `undefined` if the request target won't parse. */
function pathOf(request: IncomingMessage) {
	return URL.parse(request.url ?? "", "http://127.0.0.1")?.pathname;
}

function parametersOf(request: IncomingMessage) {
	return new URL(request.url ?? "", "http://127.0.0.1").searchParams;
}

/** The number after which to send, or `undefined` if it isn't a number. */
function readCursor(parameters: URLSearchParams, serverId: string) {
	const after = parameters.get(afterParameter) ?? "0";
	if (!validNumber.test(after)) {
		return undefined;
	}
	return parameters.get(serverParameter) === serverId ? Number(after) : 0;
}

/** The trimmed body, or `undefined` once it has answered or been hung up on. */
async function readMessage(request: IncomingMessage, response: ServerResponse) {
	const body = await text(request).catch(() => undefined);
	if (body === undefined) {
		return; // The sender hung up mid-body; there is nobody to answer.
	}
	const message = body.trim();
	if (!message) {
		respond(response, 400, "The message is empty.");
		return;
	}
	return message;
}

function holdSignal(response: ServerResponse, holdMilliseconds: number) {
	const disconnected = new AbortController();
	response.on("close", () => disconnected.abort());
	return AbortSignal.any([
		disconnected.signal,
		AbortSignal.timeout(holdMilliseconds),
	]);
}

function respond(
	response: ServerResponse,
	status: number,
	body?: string,
	contentType = "text/plain; charset=utf-8",
) {
	response.writeHead(status, { "content-type": contentType });
	response.end(body);
}
