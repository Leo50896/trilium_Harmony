// QA case T-20-2 — traces to T-20 DoD item 1 in tasks.md v10
// ("本次结论标签是 `通过`，不是 `通过（构建未验证）`").
//
// It proves: the T-20 section of tasks.md AND docs/evidence/M1/loopback-runtime.md both
// state the conclusion `通过` — the same value in both places — that this value belongs to
// the five legal labels, and that neither place fell back to `通过（构建未验证）`
// (the label the DoD reserves for "the dist was not built here").
//
// Why both places: the evidence file is what a human reads, the task table is what the
// next task reads. One saying `通过` and the other saying `通过（构建未验证）` is exactly
// the drift this case looks for.
//
// Where the documents live: this job keeps its documents OUTSIDE the repository
// (crew rule: the docs home is `<TMP>/dsh-crew/<repo>/<job-slug>/docs/`). The case finds
// it without a hard-coded absolute path, in this order:
//   1. `QA_DOCS_HOME`, when set (escape hatch for a moved docs home);
//   2. `docsHome` recorded in `.dsh-crew/jobs/<job>/state.json` in this repository -
//      that value points at the job home, so either the home itself or its `docs/`
//      child may hold `tasks/tasks.md`;
//   3. `<repo>/docs` (in case the documents were moved into the repository).
// If none of them holds `tasks/tasks.md` the case FAILS with that message instead of
// skipping: a check that cannot find its document has proved nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const JOB_SLUG = 'trilium-harmony-web';

/** The five outward labels, copied from tasks.md's "命名约定" line - the only legal set. */
const LEGAL_LABELS = ['通过', '通过（构建未验证）', '换路线 (b)', '换路线未验证', '证伪'];
const NOT_A_PROOF_OF_BUILD = '通过（构建未验证）';

function docsHome() {
    const candidates = [];
    if (process.env.QA_DOCS_HOME) {
        candidates.push(process.env.QA_DOCS_HOME);
    }
    const statePath = join(repoRoot, '.dsh-crew', 'jobs', JOB_SLUG, 'state.json');
    if (existsSync(statePath)) {
        try {
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            if (typeof state.docsHome === 'string' && state.docsHome.length > 0) {
                candidates.push(state.docsHome);
            }
        } catch {
            // A broken state file only removes this candidate; it is not the thing under test.
        }
    }
    candidates.push(join(repoRoot, 'docs'));

    // `docsHome` names the job home; the documents hang off its `docs/` child. Accept both.
    for (const candidate of candidates) {
        if (!candidate) {
            continue;
        }
        if (existsSync(join(candidate, 'tasks', 'tasks.md'))) {
            return candidate;
        }
        if (existsSync(join(candidate, 'docs', 'tasks', 'tasks.md'))) {
            return join(candidate, 'docs');
        }
    }
    return null;
}

/** The body of one `## T-<id>` section, up to the next level-1/2 heading. */
function taskSection(markdown, id) {
    const lines = markdown.split(/\r?\n/);
    const start = lines.findIndex((line) => new RegExp('^##\\s+' + id + '\\b').test(line));
    if (start < 0) {
        return null;
    }
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index++) {
        if (/^#{1,2}\s/.test(lines[index])) {
            end = index;
            break;
        }
    }
    return lines.slice(start, end).join('\n');
}

function firstBackticked(line) {
    const match = /`([^`]+)`/.exec(line ?? '');
    return match ? match[1].trim() : null;
}

/** The `- **结论**: ...` bullet that opens the T-20 section (not the values quoted inside its DoD items). */
function conclusionBullet(section) {
    return section.split(/\r?\n/).find((line) => /^-\s*\*\*结论\*\*/.test(line.trim())) ?? null;
}

/** The conclusion written in the evidence file's own "M1 对外结论" section. */
function conclusionInEvidence(markdown) {
    const lines = markdown.split(/\r?\n/);
    const start = lines.findIndex((line) => /^#{1,6}\s/.test(line) && line.includes('对外结论'));
    if (start < 0) {
        return null;
    }
    for (let index = start + 1; index < lines.length; index++) {
        if (/^#{1,2}\s/.test(lines[index])) {
            break;
        }
        if (lines[index].includes('结论') && /`[^`]+`/.test(lines[index])) {
            return lines[index];
        }
    }
    return null;
}

function assertLegalConclusion(value, where) {
    assert.ok(value !== null && value.length > 0, 'could not read a backticked conclusion value from ' + where);
    assert.ok(LEGAL_LABELS.includes(value),
        where + ' states the conclusion as `' + value + '`, which is not one of the five legal labels ('
        + LEGAL_LABELS.join(' | ') + ')');
    assert.notEqual(value, NOT_A_PROOF_OF_BUILD,
        where + ' still says `' + NOT_A_PROOF_OF_BUILD + '` - T-20 DoD 1 requires `通过` once the dist '
        + 'is our own build, and the alternative label is what the DoD forbids here');
    assert.equal(value, '通过', where + ' states the conclusion as `' + value + '`, but T-20 DoD 1 requires `通过`');
}

function readDocument(relative) {
    const home = docsHome();
    assert.ok(home !== null,
        'cannot find the docs home: none of QA_DOCS_HOME, `docsHome` in .dsh-crew/jobs/' + JOB_SLUG
        + '/state.json, or <repo>/docs holds tasks/tasks.md. Set QA_DOCS_HOME to the job\'s docs folder.');
    const path = join(home, relative);
    assert.ok(existsSync(path), 'the docs home (' + home + ') has no ' + relative);
    // A byte-order mark would put an invisible character in front of the first heading line.
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

test('DoD 1: tasks.md T-20 concludes 通过', () => {
    const markdown = readDocument(join('tasks', 'tasks.md'));
    const section = taskSection(markdown, 'T-20');
    assert.ok(section !== null, 'tasks.md has no "## T-20" section - the row this case traces to is gone');
    const line = conclusionBullet(section);
    assert.ok(line !== null, 'the T-20 section has no "- **结论**: ..." line to read a label from');
    assertLegalConclusion(firstBackticked(line), 'tasks.md T-20');
});

test('DoD 1: docs/evidence/M1/loopback-runtime.md concludes 通过', () => {
    const markdown = readDocument(join('evidence', 'M1', 'loopback-runtime.md'));
    const line = conclusionInEvidence(markdown);
    assert.ok(line !== null,
        'loopback-runtime.md has no "M1 对外结论" section, or that section carries no backticked conclusion value');
    assertLegalConclusion(firstBackticked(line), 'loopback-runtime.md section "M1 对外结论"');
});
