import { execFileSync } from "node:child_process";

/** Runs git in the app folder; an empty string where there is no git or no repository. */
function git(...args: string[]): string {
    try {
        return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return "";
    }
}

/**
 * True when the whole history is checked out. A shallow clone, as in CI's checks, dates every file
 * to its one commit; the deploy checks out everything (`fetch-depth: 0` in deploy-website.yml).
 */
export const hasFullHistory = (): boolean => git("rev-parse", "--is-shallow-repository") === "false";

/** The day a file last changed in Git (`YYYY-MM-DD`), or undefined when the history cannot say. */
export function lastCommitDate(file: string): string | undefined {
    return hasFullHistory() ? git("log", "-1", "--format=%cs", "--", file) || undefined : undefined;
}
