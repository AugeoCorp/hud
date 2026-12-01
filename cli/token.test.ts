// @vitest-environment node
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadToken, readToken, tokenFile } from "./token.ts";

// Lets a test act at the moment `loadToken` links the token file into place.
const hooks = vi.hoisted(() => ({
	beforeLink: undefined as undefined | (() => Promise<void>),
	afterLink: undefined as undefined | (() => Promise<void>),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
	const original = await importOriginal<typeof import("node:fs/promises")>();
	return {
		...original,
		link: async (existing: string, created: string) => {
			await hooks.beforeLink?.();
			await original.link(existing, created);
			await hooks.afterLink?.();
		},
	};
});

const token = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

describe("token", () => {
	let directory: string;
	let file: string;

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), "hud-token-"));
		file = join(directory, "config", "hud", "token");
	});

	afterEach(() => {
		hooks.beforeLink = undefined;
		hooks.afterLink = undefined;
		return rm(directory, { recursive: true, force: true });
	});

	/** A file as `hud serve` leaves it: only the user can touch it. */
	async function fileHolding(content: string) {
		await mkdir(join(file, ".."), { recursive: true });
		await writeFile(file, content, { mode: 0o600 });
	}

	describe("tokenFile()", () => {
		const home = "/home/someone";

		it("is under XDG_CONFIG_HOME when that is set", () => {
			expect(
				tokenFile({
					environment: { XDG_CONFIG_HOME: "/elsewhere" },
					platform: "linux",
					home,
				}),
			).toBe("/elsewhere/hud/token");
		});

		it("ignores an XDG_CONFIG_HOME that isn't an absolute path", () => {
			expect(
				tokenFile({
					environment: { XDG_CONFIG_HOME: "relative" },
					platform: "linux",
					home,
				}),
			).toBe("/home/someone/.config/hud/token");
		});

		it("is under ~/.config on Linux", () => {
			expect(tokenFile({ environment: {}, platform: "linux", home })).toBe(
				"/home/someone/.config/hud/token",
			);
		});

		it("is under Application Support on macOS", () => {
			expect(tokenFile({ environment: {}, platform: "darwin", home })).toBe(
				"/home/someone/Library/Application Support/hud/token",
			);
		});

		it("is under APPDATA on Windows", () => {
			expect(
				tokenFile({
					environment: { APPDATA: "/roaming" },
					platform: "win32",
					home,
				}),
			).toBe("/roaming/hud/token");
		});
	});

	describe("loadToken()", () => {
		describe("without a token file", () => {
			it("makes a token that readToken() accepts", async () => {
				const made = await loadToken(file);

				expect(await readToken(file)).toBe(made);
			});

			it("makes a token of 43 characters from the URL-safe alphabet", async () => {
				expect(await loadToken(file)).toMatch(/^[A-Za-z0-9_-]{43}$/);
			});

			it("lets only the user read the file", async () => {
				await loadToken(file);

				expect((await stat(file)).mode & 0o777).toBe(0o600);
			});

			it("lets only the user into the directory it made", async () => {
				await loadToken(file);

				expect((await stat(join(file, ".."))).mode & 0o777).toBe(0o700);
			});
		});

		describe("with a token file already", () => {
			it("keeps the token it finds, and leaves the file as it was", async () => {
				await fileHolding(`${token}\n`);

				expect({
					returned: await loadToken(file),
					content: await readFile(file, "utf8"),
				}).toEqual({ returned: token, content: `${token}\n` });
			});

			it("refuses a file that holds no token, without touching it", async () => {
				await fileHolding("short\n");

				await expect(loadToken(file)).rejects.toThrow(/doesn't hold a token/);
				expect(await readFile(file, "utf8")).toBe("short\n");
			});
		});

		describe("when another server makes the file first", () => {
			beforeEach(() => {
				hooks.beforeLink = () => fileHolding(`${token}\n`);
			});

			it("returns the winner's token", async () => {
				expect(await loadToken(file)).toBe(token);
			});

			it("leaves the winner's file as it was", async () => {
				await loadToken(file);

				expect(await readFile(file, "utf8")).toBe(`${token}\n`);
			});

			it("leaves nothing else in the directory", async () => {
				await loadToken(file);

				expect(await readdir(join(file, ".."))).toEqual(["token"]);
			});
		});

		describe("while the file is being made", () => {
			it("never shows a reader a file that isn't whole", async () => {
				let seen: string | undefined;
				hooks.afterLink = async () => {
					seen = await readToken(file);
				};
				const made = await loadToken(file);

				expect(seen).toBe(made);
			});

			it("leaves nothing but the token in the directory", async () => {
				await loadToken(file);

				expect(await readdir(join(file, ".."))).toEqual(["token"]);
			});
		});
	});

	describe("readToken()", () => {
		it("reads the token", async () => {
			await fileHolding(token);

			expect(await readToken(file)).toBe(token);
		});

		it("drops a trailing newline", async () => {
			await fileHolding(`${token}\n`);

			expect(await readToken(file)).toBe(token);
		});

		it("drops a trailing carriage return and newline", async () => {
			await fileHolding(`${token}\r\n`);

			expect(await readToken(file)).toBe(token);
		});

		describe("when there is no file", () => {
			it("says so in one line, with the path", async () => {
				await expect(readToken(file)).rejects.toThrow(
					`There is no token file at ${file}. Start \`hud serve\` to make one.`,
				);
			});
		});

		describe("when the file can't be read", () => {
			it("names the path and the reason, not the contents", async () => {
				await mkdir(file, { recursive: true });

				await expect(readToken(file)).rejects.toThrow(
					`Can't read the token file at ${file}: EISDIR.`,
				);
			});
		});

		describe.each([
			["empty", ""],
			["only a newline", "\n"],
			["too short", "short"],
			["one character too long", `${token}x`],
			["two lines", `${token}\n${token}\n`],
			["holding spaces", `${token} ${token}`],
		])("when the file is %s", (_name, content) => {
			beforeEach(() => fileHolding(content));

			it("refuses it", async () => {
				await expect(readToken(file)).rejects.toThrow(/doesn't hold a token/);
			});
		});

		describe.each([
			["two lines", `${token}\n${token}\n`],
			["holding spaces", `${token} ${token}`],
		])("when the file holds a token and more, as %s", (_name, content) => {
			it("leaves what it found out of the message", async () => {
				await fileHolding(content);
				const failure = await readToken(file).catch((error: Error) => error);

				expect((failure as Error).message).not.toContain(token);
			});
		});
	});
});
