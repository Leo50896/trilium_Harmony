#!/usr/bin/env node
/**
 * T-02's typecheck gate: upstream's own compiler, one flat project, green on "no NEW error".
 *
 * It runs `web/node_modules/@typescript/native/bin/tsc -p tsconfig.typecheck.json --pretty false`
 * with the working directory at `web/` - the same binary upstream's own `typecheck` script starts, so
 * there is never a "two compilers, two answers" - and subtracts the known-error ledger
 * (`compatibility/build/typecheck-baseline.txt`, exactly one entry today). An error no entry covers
 * is `new` (exit 1); an entry no error answers is `stale` (exit 1). Both directions are red, the same
 * shape `qa/fork-web-client/red-diff.mjs` uses for the known-red ledger, so one known error can
 * neither hide a new one nor quietly multiply.
 *
 * Three things this gate is NOT:
 *
 * 1. `--skip-build` does not run it, and must not. That flag means "reuse the existing dist"; it does
 *    not even check for pnpm, and a tree without `web/node_modules` would fail here for a reason that
 *    says nothing about the code. A `--skip-build` bundle is for iterating on `entry/`, so a release
 *    run has to go through the full chain once.
 * 2. `pnpm -C web run typecheck` is not this gate. That is upstream's whole-tree check: `tsc --build`
 *    on `web/`, which walks 21 project references - six of them pointing at apps this repository does
 *    not vendor (`website`, `dump-db`, `edit-docs`, `db-compare`, `script-deployer`, `showcase`) - so
 *    it is a manual "look at the whole tree" command. The gate is this file, on one flat project.
 * 3. It does not cover the standalone app's two web-worker projects. `tsconfig.sw.json` and
 *    `tsconfig.worker.json` are separate programs compiled with `lib: ["WebWorker"]`, while this flat
 *    project holds the DOM lib instead, so `apps/standalone/src/sw.ts`, `local-server-worker.ts`,
 *    `test_setup.ts`, `test_environment_worker.ts`, `lightweight/**` and `stubs/**` are NOT checked
 *    here. They are only checked by `tsc --build` at the upstream root - this gate's coverage is
 *    narrower than "the whole app", and that has to be readable without reading the code.
 *
 * Usage:
 *   node compatibility/build/typecheck.mjs             # the gate: exit 0 means no new error
 *   node compatibility/build/typecheck.mjs --measure   # diagnostics only: counts and ownership
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const upstreamRoot = join(repoRoot, "web");
const projectPath = join(upstreamRoot, "tsconfig.typecheck.json");
const compilerPath = join(upstreamRoot, "node_modules", "@typescript", "native", "bin", "tsc");
const baselinePath = join(here, "typecheck-baseline.txt");
const measure = process.argv.includes("--measure");

/** Enough of a failing run to see what broke, without pasting a whole tree's worth of diagnostics. */
const HEAD_LINES = 20;

function fail(message) {
    console.error("typecheck: " + message);
    process.exit(1);
}

function step(message) {
    console.log("typecheck: " + message);
}

/** `path(line,column): error TSxxxx: message` - the only shape `--pretty false` emits. */
const DIAGNOSTIC = /^(?<file>.+?)\((?<line>\d+),(?<column>\d+)\): error (?<code>TS\d+): (?<message>.*)$/;

/**
 * A ledger key needs the path relative to `web/`, because that is how the ledger is written and how
 * upstream's own script reads paths. The compiler answers relative to `web/` for everything it
 * reached inside it, but a file reached through a junction keeps its real path, so both shapes land
 * on the same key.
 */
function ledgerPath(reported) {
    const path = reported.replace(/\\/g, "/");
    const absolute = path.startsWith("/") || /^[A-Za-z]:\//.test(path);
    if (!absolute) {
        return path;
    }
    const marker = "/web/";
    const at = path.lastIndexOf(marker);
    return at === -1 ? path : path.slice(at + marker.length);
}

function parseDiagnostics(output) {
    const errors = [];
    for (const raw of output.split(/\r?\n/)) {
        const match = DIAGNOSTIC.exec(raw);
        if (match === null) {
            continue;
        }
        errors.push({
            path: ledgerPath(match.groups.file),
            line: Number(match.groups.line),
            column: Number(match.groups.column),
            code: match.groups.code,
            // The identifier is what tells two errors of the same code in the same file apart, and it
            // is the one part of the message that reads the same for the reader and the compiler.
            identifier: /'([^']+)'/.exec(match.groups.message)?.[1] ?? "",
            raw: raw.trim()
        });
    }
    return errors;
}

/**
 * The ledger, as data. A missing file is a failure: a program that answers exactly one known error
 * and a ledger that is gone are not the same fact, and only one of them is a green gate.
 */
function readBaseline() {
    if (!existsSync(baselinePath)) {
        fail("no known-error ledger at " + relative(repoRoot, baselinePath) + " - it holds one entry per "
            + "known error (and no file at all if the program is clean)");
    }
    const entries = [];
    const lines = readFileSync(baselinePath, "utf8").split(/\r?\n/);
    for (const [index, raw] of lines.entries()) {
        const line = raw.trim();
        if (line === "" || line.startsWith("#")) {
            continue;
        }
        const parts = line.split("|").map((part) => part.trim());
        const head = /^(?<path>.+?):(?<line>\d+)\s+(?<code>TS\d+)$/.exec(parts[0] ?? "");
        if (head === null || parts.length < 3) {
            fail("baseline line " + (index + 1) + " is not `<path>:<line> <TS code> | <identifier> | <reason>`: "
                + raw);
        }
        entries.push({
            path: ledgerPath(head.groups.path),
            line: Number(head.groups.line),
            code: head.groups.code,
            identifier: parts[1],
            reason: parts[2],
            raw: line
        });
    }
    return entries;
}

const keyOf = (entry) => entry.path + " " + entry.code + " " + entry.identifier;

function runCompiler() {
    if (!existsSync(projectPath)) {
        fail("no flat project at " + relative(repoRoot, projectPath) + " - T-02 owns it");
    }
    if (!existsSync(compilerPath)) {
        // Never fall back to whatever `tsc` is on PATH: a different compiler is a different answer,
        // and the whole point of this gate is that it agrees with the command a human runs.
        fail("no TypeScript compiler at " + relative(repoRoot, compilerPath) + " - run \"pnpm install\" in "
            + relative(repoRoot, upstreamRoot) + " first (this gate always uses upstream's own binary, never "
            + "another tsc from PATH)");
    }
    step("tsc -p " + relative(repoRoot, projectPath) + " --pretty false (upstream's own compiler)");
    const result = spawnSync(process.execPath, [compilerPath, "-p", "tsconfig.typecheck.json", "--pretty", "false"], {
        cwd: upstreamRoot,
        encoding: "utf8"
    });
    if (result.error !== undefined) {
        fail("could not start the compiler: " + result.error.message);
    }
    return { status: result.status, output: (result.stdout ?? "") + (result.stderr ?? "") };
}

function head(output) {
    return output.split(/\r?\n/).filter((line) => line.trim() !== "").slice(0, HEAD_LINES);
}

function main() {
    const compiled = runCompiler();
    const errors = parseDiagnostics(compiled.output);

    if (compiled.status !== 0 && errors.length === 0) {
        // A non-zero exit with nothing to parse: a configuration error (`TS5069`, `TS18003`) or a
        // crash. It is not a "new error" - it is the gate being unable to measure - so say so.
        console.error(head(compiled.output).join("\n"));
        fail("the compiler failed (exit " + compiled.status + ") without a diagnostic this gate can read");
    }

    const baseline = readBaseline();
    // Every entry has to answer exactly one error, and every error has to be answered by at most one
    // entry: matching once and removing it from the pool is what makes a second copy of the same
    // error count as `new` instead of hiding behind the first.
    const pool = [...errors];
    const stale = [];
    for (const entry of baseline) {
        const at = pool.findIndex((error) => keyOf(error) === keyOf(entry));
        if (at === -1) {
            stale.push(entry);
        } else {
            pool.splice(at, 1);
        }
    }
    const added = pool;

    step(baseline.length + " known baseline error(s), " + added.length + " new, " + stale.length + " stale ("
        + errors.length + " error(s) reported)");

    if (measure) {
        // Diagnostics only: what the compiler said, whose it is, and what the ledger thinks. Never a
        // verdict - `--measure` does not decide green, and exits 0 once it has said its piece.
        for (const error of errors) {
            const known = baseline.some((entry) => keyOf(entry) === keyOf(error));
            console.log("typecheck: " + (known ? "known " : "new   ") + error.path + "(" + error.line + ","
                + error.column + ") " + error.code + " " + JSON.stringify(error.identifier));
        }
        for (const entry of stale) {
            console.log("typecheck: stale " + entry.raw);
        }
        return;
    }

    if (stale.length > 0) {
        console.error("typecheck: " + stale.length + " baseline entr" + (stale.length === 1 ? "y" : "ies")
            + " no error answers any more (stale) - delete " + (stale.length === 1 ? "it" : "them")
            + " in the same commit, and say so in the message:");
        for (const entry of stale) {
            console.error("  " + entry.raw);
        }
    }

    if (added.length > 0) {
        console.error("typecheck: " + added.length + " new error(s) the baseline does not carry"
            + " (compatibility/build/typecheck-baseline.txt), first " + HEAD_LINES + " line(s):");
        console.error(head(compiled.output).join("\n"));
    }

    if (stale.length > 0 || added.length > 0) {
        process.exitCode = 1;
        return;
    }
    step("no new error");
}

main();
