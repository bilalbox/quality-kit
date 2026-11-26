import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

export class StepFailed extends Error {}

/** Environment for adoption steps: baseline updates are refused under `CI`. */
export function adopterEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	delete env.CI;
	delete env.HUSKY;
	return env;
}

export function ciEnv(): NodeJS.ProcessEnv {
	return { ...process.env, CI: "true" };
}

/** Run a command with inherited stdio; throw StepFailed on a non-zero exit. */
export function sh(
	cwd: string,
	argv: readonly string[],
	env: NodeJS.ProcessEnv = adopterEnv(),
): void {
	const [cmd, ...args] = argv;
	console.log(`$ ${argv.join(" ")}`);
	const res = spawnSync(cmd!, args, { cwd, env, stdio: "inherit" });
	if (res.error) throw new StepFailed(`${cmd}: ${res.error.message}`);
	if (res.status !== 0) {
		throw new StepFailed(`\`${argv.join(" ")}\` exited ${res.status ?? res.signal}`);
	}
}

export function onPath(bin: string): boolean {
	return spawnSync("sh", ["-c", `command -v "${bin}"`], { stdio: "ignore" }).status === 0;
}

export function editJson<T>(path: string, edit: (value: T) => void): void {
	const value = JSON.parse(readFileSync(path, "utf8")) as T;
	edit(value);
	writeFileSync(path, `${JSON.stringify(value, null, "\t")}\n`);
}
