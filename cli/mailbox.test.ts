// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import { Mailbox } from "./mailbox.ts";

describe("Mailbox", () => {
	let mailbox: Mailbox;
	let signal: AbortSignal;

	beforeEach(() => {
		mailbox = new Mailbox();
		signal = new AbortController().signal;
	});

	describe("when a message was put before anyone took", () => {
		beforeEach(() => mailbox.put("first"));

		it("gives it to the next taker", async () => {
			expect(await mailbox.take(signal)).toBe("first");
		});

		it("gives it to only one taker", async () => {
			await mailbox.take(signal);
			const controller = new AbortController();
			const second = mailbox.take(controller.signal);
			controller.abort();

			expect(await second).toBeUndefined();
		});
	});

	describe("when several messages were put", () => {
		beforeEach(() => {
			mailbox.put("first");
			mailbox.put("second");
		});

		it("gives them out oldest first", async () => {
			const taken = [await mailbox.take(signal), await mailbox.take(signal)];

			expect(taken).toEqual(["first", "second"]);
		});
	});

	describe("when someone is waiting", () => {
		it("gives them the next message put", async () => {
			const waiting = mailbox.take(signal);
			mailbox.put("hello");

			expect(await waiting).toBe("hello");
		});

		it("gives each message to the longest waiter", async () => {
			const first = mailbox.take(signal);
			const second = mailbox.take(signal);
			mailbox.put("one");
			mailbox.put("two");

			expect(await Promise.all([first, second])).toEqual(["one", "two"]);
		});
	});

	describe("when a message is put back", () => {
		beforeEach(() => mailbox.put("second"));

		it("gives it out before the messages already kept", async () => {
			mailbox.putBack("first");
			const taken = [await mailbox.take(signal), await mailbox.take(signal)];

			expect(taken).toEqual(["first", "second"]);
		});
	});

	describe("when a message is put back while someone is waiting", () => {
		it("gives it to them", async () => {
			const waiting = mailbox.take(signal);
			mailbox.putBack("hello");

			expect(await waiting).toBe("hello");
		});
	});

	describe("when the signal aborts while waiting", () => {
		let controller: AbortController;

		beforeEach(() => {
			controller = new AbortController();
		});

		it("gives up with undefined", async () => {
			const waiting = mailbox.take(controller.signal);
			controller.abort();

			expect(await waiting).toBeUndefined();
		});

		it("keeps the next message for someone else", async () => {
			const abandoned = mailbox.take(controller.signal);
			controller.abort();
			await abandoned;
			mailbox.put("still here");

			expect(await mailbox.take(signal)).toBe("still here");
		});
	});

	describe("when the signal has already aborted", () => {
		beforeEach(() => mailbox.put("waiting"));

		it("gives up with undefined", async () => {
			expect(await mailbox.take(AbortSignal.abort())).toBeUndefined();
		});

		it("leaves the message for someone else", async () => {
			await mailbox.take(AbortSignal.abort());

			expect(await mailbox.take(signal)).toBe("waiting");
		});
	});
});
