// playpen imports this file on the host, so it and everything it imports runs
// as you. That is gated by an approval prompt keyed to the import graph; see
// src/session/trust.ts. The type import above is erased before Node loads
// anything, which keeps this a one-file graph.
export default {
	masked: ["node_modules"],
	setup: ["sudo apt-get install --yes gh", "npm ci"],

	network: {
		// The host's `hud serve`, reached by a `hud session` in the VM.
		ports: [4837],
		allow: [
			"github.com",
			"githubusercontent.com",
			// Browser support checks.
			"caniuse.com",
			"developer.mozilla.org",
			"ubuntu.com",
			"playwright.dev",
			// playwright.dev redirects browser downloads here.
			"storage.googleapis.com",
			"mcp-proxy.anthropic.com",
			// Claude Code login and OAuth token refresh.
			"claude.ai",
			"claude.com",
			"platform.claude.com",
			// Artifacts and Claude in Chrome.
			"claudeusercontent.com",
			"zed.dev",
			"delta.dev",
			"releases.delta.dev",
			"delta.zed.dev",
		],
	},
};
