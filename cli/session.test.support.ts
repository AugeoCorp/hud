// A stand-in for `claude --print --input-format stream-json ...`: speaks the
// same lines, one turn per user message, without a model behind it.
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin });

lines.on("line", (line) => {
	const content = JSON.parse(line).message.content as string;
	print({ type: "system", subtype: "init" });
	process.stdout.write("this line is not JSON\n");
	print({ type: "something_new_from_a_later_version" });
	if (content === "arguments") {
		print({
			type: "result",
			subtype: "success",
			result: JSON.stringify(process.argv.slice(2)),
		});
		return;
	}
	if (content === "exit now") {
		process.exit(3);
	}
	if (content === "break") {
		print({
			type: "result",
			subtype: "error_max_turns",
			is_error: true,
		});
		return;
	}
	if (content === "break without a reason") {
		print({ type: "result", is_error: true });
		return;
	}
	if (content === "slow") {
		// Holds its reply until the input closes, as a long turn would.
		print({ type: "result", subtype: "success", result: "thinking" });
		lines.once("close", () => {
			print({ type: "result", subtype: "success", result: "heard slow" });
			process.exit();
		});
		return;
	}
	if (content === "hold") {
		// Holds its turn open, ignoring the input closing, until it is signalled.
		print({ type: "result", subtype: "success", result: `pid ${process.pid}` });
		const keepAlive = setInterval(() => {}, 1000);
		process.once("SIGUSR1", () => {
			clearInterval(keepAlive);
			print({ type: "result", subtype: "success", result: "heard hold" });
			process.exit();
		});
		return;
	}
	if (content === "odd") {
		["[]", "null", "42", '"result"'].forEach((text) => {
			process.stdout.write(`${text}\n`);
		});
		print({ type: "result", subtype: "success", result: 5 });
		print({ type: "result", is_error: false });
		print({ type: "result", subtype: 7, is_error: false });
	}
	if (content === "stay quiet") {
		print({ type: "result", subtype: "success", is_error: false, result: "" });
		return;
	}
	print({
		type: "result",
		subtype: "success",
		is_error: false,
		result: `heard ${content}`,
	});
});

function print(output: object) {
	process.stdout.write(`${JSON.stringify(output)}\n`);
}
