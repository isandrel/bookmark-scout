import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * GitHub blocks this trigger in public repositories (since 2026-12-02): the run ends as a "Startup
 * failure" that no pull request check shows, so the greeting was broken for weeks unnoticed. It
 * also hands a write token and the secrets to runs started from forks. Use `pull_request`.
 */
const BLOCKED_TRIGGER = "pull_request_target";

const folder = join(import.meta.dir, "..", ".github", "workflows");
const workflows = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name));

/** The event names of a workflow, whose `on` is a name, a list of names, or a table by name. */
function triggers(file: string): string[] {
  const { on } = Bun.YAML.parse(readFileSync(join(folder, file), "utf8")) as {
    on: string | string[] | Record<string, unknown>;
  };
  if (typeof on === "string") return [on];
  return Array.isArray(on) ? on : Object.keys(on);
}

describe("workflow triggers", () => {
  it.each(workflows)("%s starts on events GitHub runs in public repositories", (file) => {
    const events = triggers(file);
    expect(events).not.toBeEmpty();
    expect(events).not.toContain(BLOCKED_TRIGGER);
  });
});
