import { randomBytes, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// What `makeToken` produces: 32 bytes as 43 base64url characters. Anything
// else in the file is refused, so a hand-edited short word can't become the
// token.
const validToken = /^[A-Za-z0-9_-]{43}$/;

/** Where the token lives: in the user's config directory, as `hud/token`. */
export function tokenFile({
	environment = process.env,
	platform = process.platform,
	home = homedir(),
}: {
	environment?: Record<string, string | undefined>;
	platform?: NodeJS.Platform;
	home?: string;
} = {}) {
	return join(configDirectory(environment, platform, home), "hud", "token");
}

/**
 * For `hud serve`: the token in `file`, made first if there is no file. The
 * token is written to a temporary file in the same directory and linked into
 * place, so `file` never exists half written, and two servers starting
 * together end up reading the same winner's file.
 */
export async function loadToken(file: string) {
	await mkdir(dirname(file), { recursive: true, mode: 0o700 });
	const temporary = join(dirname(file), `.token.${randomUUID()}`);
	try {
		await writeFile(temporary, `${makeToken()}\n`, {
			mode: 0o600,
			flag: "wx",
		});
		await link(temporary, file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
			throw new Error(
				`Can't write the token file at ${file}: ${(error as NodeJS.ErrnoException).code ?? "unknown error"}.`,
			);
		}
	} finally {
		await rm(temporary, { force: true });
	}
	return readToken(file);
}

/** For the clients: the token in `file`, which `hud serve` makes. */
export async function readToken(file: string) {
	const content = await readFile(file, "utf8").catch(
		(error: NodeJS.ErrnoException) => {
			throw new Error(
				error.code === "ENOENT"
					? `There is no token file at ${file}. Start \`hud serve\` to make one.`
					: `Can't read the token file at ${file}: ${error.code ?? "unknown error"}.`,
			);
		},
	);
	const token = content.trim();
	if (!validToken.test(token)) {
		throw new Error(
			`The file at ${file} doesn't hold a token. Delete it and restart \`hud serve\`.`,
		);
	}
	return token;
}

function makeToken() {
	return randomBytes(32).toString("base64url");
}

function configDirectory(
	environment: Record<string, string | undefined>,
	platform: NodeJS.Platform,
	home: string,
) {
	const { XDG_CONFIG_HOME: configured, APPDATA } = environment;
	if (configured?.startsWith("/")) {
		return configured;
	}
	if (platform === "darwin") {
		return join(home, "Library", "Application Support");
	}
	if (platform === "win32") {
		return APPDATA ?? join(home, "AppData", "Roaming");
	}
	return join(home, ".config");
}
