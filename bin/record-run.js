"use strict";

const { execFileSync } = require("node:child_process");
const { realpathSync } = require("node:fs");
const { isAbsolute, relative, resolve, sep } = require("node:path");

const fileOptions = new Set(["apply", "report", "guardrail-plan", "report-columns", "out"]);

function sourceCommit() {
  const root = realpathSync(resolve(__dirname, ".."));
  // The caller may have set Git variables for a different checkout.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  const git = (...args) => execFileSync("git", ["--no-optional-locks", "-C", root, ...args], {
    encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"],
  }).replace(/\r?\n$/, "");
  const advice = "To use --replay, run bin/fdr-cliff.js from a Git checkout of fdr-cliff with Git on your PATH.";
  try {
    if (realpathSync(git("rev-parse", "--show-toplevel")) === root) {
      const commit = git("rev-parse", "--verify", "HEAD^{commit}");
      if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
        const status = git("status", "--porcelain=v1", "--untracked-files=all", "--", "bin", "docs/core.js", "package.json");
        return { root, commit, dirty: status !== "" };
      }
    }
  } catch {
    throw new Error(advice);
  }
  throw new Error(advice);
}

function shellWord(arg) {
  return /^[A-Za-z0-9_./:=+@%-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\"'\"'")}'`;
}

function recordRun(args, tokens) {
  const { root, commit, dirty } = sourceCommit();
  const commandArgs = [...args];
  const caller = relative(root, process.cwd());
  if (caller) {
    for (const { kind, name, rawName, index, value, inlineValue } of tokens) {
      if (kind !== "option" || !fileOptions.has(name) || !value || isAbsolute(value)) continue;
      // Preserve the original path's traversal through any symbolic links.
      const file = `${caller}${sep}${value}`;
      if (inlineValue) commandArgs[index] = `${rawName}=${file}`;
      else commandArgs[index + 1] = file;
    }
  }
  const command = ["node", "bin/fdr-cliff.js", ...commandArgs.map(shellWord)].join(" ");
  const fenceLength = (command.match(/`+/g) ?? []).reduce((length, ticks) => Math.max(length, ticks.length + 1), 3);
  const fence = "`".repeat(fenceLength);
  const lines = ["## Repeat this run", "", `Source commit \`${commit}\`.`];
  if (dirty) lines.push("This run used local source changes. Keep this copy of the tool to repeat it.");
  lines.push("", "Run from the checkout root with the same input files at the paths below. Use a new path for `--out`.",
    "", `${fence}sh`, command, fence, "");
  return lines;
}

module.exports = { recordRun };
