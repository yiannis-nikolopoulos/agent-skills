#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { REPO_ROOT, Suite, walk } from "./lib.mjs";

const s = new Suite("Installer contracts");
const home = mkdtempSync(join(tmpdir(), "agent-skills-install-"));
const install = (targetHome, ...args) => spawnSync("bash", [join(REPO_ROOT, "scripts/sync-symlinks.sh"), ...args], {
  cwd: REPO_ROOT,
  env: { ...process.env, HOME: targetHome },
  encoding: "utf8",
  timeout: 30000,
});

try {
  const preview = install(home, "--dry-run");
  s.check("dry run leaves a fresh home unchanged", preview.status === 0 && readdirSync(home).length === 0,
    preview.stderr);
  const result = install(home);
  s.check("full install succeeds", result.status === 0, result.stderr);
  const expected = walk(join(REPO_ROOT, "skills"))
    .filter((file) => basename(file) === "SKILL.md")
    .map((file) => [join("skills", basename(dirname(file))), dirname(file)]);
  expected.push(...readdirSync(join(REPO_ROOT, "agents"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => [join("agents", file), join(REPO_ROOT, "agents", file)]));
  expected.push(...readdirSync(join(REPO_ROOT, "skills/workflow/autonomous-workflow/templates"))
    .filter((file) => /^aw-.*\.agent\.md$/.test(file))
    .map((file) => [join("agents", file.replace(".agent.md", ".md")),
      join(REPO_ROOT, "skills/workflow/autonomous-workflow/templates", file)]));
  expected.push(["rules/autonomous-workflow-routing.md",
    join(REPO_ROOT, "skills/workflow/autonomous-workflow/templates/routing.rule.md")]);
  for (const [destination, source] of expected) {
    let actual;
    try { actual = realpathSync(join(home, ".claude", destination)); } catch { actual = "missing"; }
    s.check(`full install resolves ${destination}`, actual === realpathSync(source), actual);
  }

  const rerun = install(home);
  s.check("full install is repeatable", rerun.status === 0, rerun.stderr);
  for (const [destination, source] of expected) {
    s.check(`repeat install preserves ${destination}`,
      realpathSync(join(home, ".claude", destination)) === realpathSync(source));
  }

  for (const destination of ["agents/aw-planner.md", "agents/aw-executor.md", "agents/aw-tester.md",
    "rules/autonomous-workflow-routing.md"]) {
    for (const kind of ["file", "directory"]) {
      const collisionHome = join(home, destination.replaceAll("/", "-"), kind);
      const target = join(collisionHome, ".claude", destination);
      mkdirSync(dirname(target), { recursive: true });
      if (kind === "directory") mkdirSync(target);
      else writeFileSync(target, "personal configuration\n");
      const result = install(collisionHome);
      const preserved = kind === "directory"
        ? lstatSync(target).isDirectory() && readdirSync(target).length === 0
        : !lstatSync(target).isSymbolicLink() && readFileSync(target, "utf8") === "personal configuration\n";
      s.check(`install refuses and preserves a ${kind} at ${destination}`,
        result.status !== 0 && preserved, result.stderr || "collision was overwritten or accepted");
    }
    const repairHome = join(home, destination.replaceAll("/", "-"), "symlink");
    const target = join(repairHome, ".claude", destination);
    const unrelated = join(repairHome, "unrelated");
    mkdirSync(dirname(target), { recursive: true });
    mkdirSync(unrelated);
    symlinkSync(unrelated, target);
    const repaired = install(repairHome);
    const source = expected.find(([path]) => path === destination)[1];
    s.check(`install repairs a directory symlink at ${destination} without writing through it`,
      repaired.status === 0 && realpathSync(target) === realpathSync(source) && readdirSync(unrelated).length === 0,
      repaired.stderr);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

process.exit(s.report() ? 0 : 1);
