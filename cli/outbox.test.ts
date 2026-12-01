// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import { Outbox } from "./outbox.ts";

describe("Outbox", () => {
	let outbox: Outbox;
	let signal: AbortSignal;

	beforeEach(() => {
		outbox = new Outbox();
		signal = new AbortController().signal;
	});

	describe("when messages were put before anyone asked", () => {
		beforeEach(() => {
			outbox.put("first");
			outbox.put("second");
		});

		it("numbers them counting up from 1", async () => {
			const first = await outbox.next(0, signal);
			const second = await outbox.next(1, signal);

			expect([first?.number, second?.number]).toEqual([1, 2]);
		});

		it("gives the oldest message after the cursor", async () => {
			expect(await outbox.next(0, signal)).toEqual({
				number: 1,
				text: "first",
			});
		});

		it("gives the same message again to the same cursor", async () => {
			await outbox.next(0, signal);

			expect(await outbox.next(0, signal)).toEqual({
				number: 1,
				text: "first",
			});
		});

		it("skips what the cursor has already passed", async () => {
			expect(await outbox.next(1, signal)).toEqual({
				number: 2,
				text: "second",
			});
		});

		it("forgets a message once asked for something after it", async () => {
			await outbox.next(1, signal);

			expect((await outbox.next(0, signal))?.number).toBe(2);
		});

		it("reports the number of the last message put", () => {
			expect(outbox.lastNumber).toBe(2);
		});
	});

	describe("when nothing is waiting to be given", () => {
		it("gives the next message put", async () => {
			const waiting = outbox.next(0, signal);
			outbox.put("hello");

			expect(await waiting).toEqual({ number: 1, text: "hello" });
		});

		it("waits for a message after the cursor, not one at it", async () => {
			outbox.put("first");
			const waiting = outbox.next(1, signal);
			outbox.put("second");

			expect(await waiting).toEqual({ number: 2, text: "second" });
		});

		it("reports 0 as the last number", () => {
			expect(outbox.lastNumber).toBe(0);
		});
	});

	describe("when the signal aborts while waiting", () => {
		let controller: AbortController;

		beforeEach(() => {
			controller = new AbortController();
		});

		it("gives up with undefined", async () => {
			const waiting = outbox.next(0, controller.signal);
			controller.abort();

			expect(await waiting).toBeUndefined();
		});

		it("keeps the next message for the next ask", async () => {
			const abandoned = outbox.next(0, controller.signal);
			controller.abort();
			await abandoned;
			outbox.put("still here");

			expect(await outbox.next(0, signal)).toEqual({
				number: 1,
				text: "still here",
			});
		});
	});

	describe("when the signal has already aborted", () => {
		beforeEach(() => outbox.put("waiting"));

		it("gives the message that is there", async () => {
			expect(await outbox.next(0, AbortSignal.abort())).toEqual({
				number: 1,
				text: "waiting",
			});
		});

		it("gives up with undefined when there is none", async () => {
			expect(await outbox.next(1, AbortSignal.abort())).toBeUndefined();
		});
	});
});
