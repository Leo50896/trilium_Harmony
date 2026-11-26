// Unit case T-13 - the camera and the photo album behind channel C (`pickImage`).
//
// Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
// version), §C1 `pickImage`. Task T-13 owns three files and this case measures all three:
//
//   - `entry/src/main/ets/core/pick-image-shape.ts` - the pure half: what one picked picture is
//     (mime type, file name, base64), the 16 MB ceiling, the cancel rule, and the two small lookups
//     that turn a picker's URI into an answer. Plain Node loads it with the types stripped, the same
//     way `qa/T-12/kit-shape.test.mjs` loads `kit-shape.ts`.
//   - `entry/src/main/ets/host/kit/PickImage.ets` - the host half: the two pickers. Plain Node
//     cannot load an ArkTS file that imports `@ohos.*`, so it is read as text and asserted on, the
//     way `qa/T-09/host-http.test.mjs` checks the host wiring.
//   - `compatibility/overlay/standalone/45-pick-image.js` - the page half: which of the attach menu's
//     rows ask for a picture (`pictureRequestFor`), the tap that reaches them, and what happens to the
//     base64 afterwards. Driven through `install(deps)` with a fake page and the app's own menu shape.
//     T-13 wrote it as two entries mounted into the editor's toolbar island; task T-01 removed those
//     entries and the file now answers the attach menu's "相机" and "图像" rows instead, so the DoD 7
//     tests at the bottom assert the two rows, and the DoD 5 flow is reached through a tap on one.
//
// Red first: when this file was written none of the three existed, so the import below stopped the
// run with ERR_MODULE_NOT_FOUND and every host case failed with "the file is missing". Both reds are
// in the report. The task row's DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    SOURCE_ALBUM,
    SOURCE_CAMERA,
    MAX_BASE64_CHARS,
    decodedByteLength,
    parseKitCall
} from '../../entry/src/main/ets/core/kit-shape.ts';
import {
    MIME_JPEG,
    MIME_PNG,
    extensionForMime,
    fileNameForPath,
    isCancelledSelection,
    mimeTypeForPath,
    pickImageAnswer,
    pickedFileName
} from '../../entry/src/main/ets/core/pick-image-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const pickImageHostPath = join(etsRoot, 'host', 'kit', 'PickImage.ets');
const pickShapePath = join(etsRoot, 'core', 'pick-image-shape.ts');
const overlayPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '45-pick-image.js');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** One file, comments stripped, with a named assertion when it is not there yet. */
function code(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return stripComments(readFileSync(path, 'utf8'));
}

/** `/^E_...: /` - the one shape every named failure has on both sides of this channel. */
function namedError(pattern) {
    return (error) => {
        assert.equal(error instanceof Error, true, 'a named failure must be an Error, got: ' + error);
        assert.match(error.message, pattern);
        return true;
    };
}

/** A `data:`-free base64 alphabet: `'QUJD'` is three bytes (0x41 0x42 0x43). */
const THREE_BYTES = 'QUJD';

// ---------------------------------------------------------------------------
// DoD 1 - the request: source is camera or album and nothing else
// ---------------------------------------------------------------------------

test('DoD 1: source=camera and source=album are the two requests the host accepts', () => {
    const camera = parseKitCall('pickImage', JSON.stringify({ source: SOURCE_CAMERA }));
    assert.equal(camera.method, 'pickImage');
    assert.equal(camera.source, 'camera');

    const album = parseKitCall('pickImage', JSON.stringify({ source: SOURCE_ALBUM }));
    assert.equal(album.source, 'album');
});

test('DoD 1: any other source is E_INVALID_REQUEST, and the message names both allowed values', () => {
    for (const request of [{}, { source: '' }, { source: 'files' }, { source: 'Camera' }, { source: 3 }]) {
        assert.throws(() => parseKitCall('pickImage', JSON.stringify(request)),
            namedError(/^E_INVALID_REQUEST: /),
            'request ' + JSON.stringify(request) + ' must be refused by name');
    }
});

test('DoD 1: an extra field beside the source is ignored, not refused', () => {
    const call = parseKitCall('pickImage', JSON.stringify({ source: SOURCE_CAMERA, quality: 'high' }));
    assert.equal(call.source, 'camera', 'a later task may add a field, and this side must not break on it');
});

// ---------------------------------------------------------------------------
// DoD 1 - the answer: three fields, and the 16 MB ceiling with its real size
// ---------------------------------------------------------------------------

test('DoD 1: the answer carries mimeType, fileName and base64, unchanged and complete', () => {
    const text = pickImageAnswer(MIME_JPEG, 'IMG_0042.jpg', THREE_BYTES);
    const answer = JSON.parse(text);
    assert.deepEqual(answer, { mimeType: 'image/jpeg', fileName: 'IMG_0042.jpg', base64: THREE_BYTES },
        'the three fields the contract names (§C1), and nothing invented beside them');
    assert.equal(Array.isArray(answer), false, 'the answer is an object, not an array');
});

test('DoD 1: a missing or blank field is E_INVALID_REQUEST naming that field', () => {
    const cases = [
        ['', 'a.jpg', THREE_BYTES, 'mimeType'],
        [MIME_PNG, '', THREE_BYTES, 'fileName'],
        [MIME_PNG, 'a.png', '', 'base64'],
        [MIME_PNG, '   ', THREE_BYTES, 'fileName']
    ];
    for (const [mimeType, fileName, base64, field] of cases) {
        assert.throws(() => pickImageAnswer(mimeType, fileName, base64), (error) => {
            assert.match(error.message, /^E_INVALID_REQUEST: /);
            assert.ok(error.message.includes('"' + field + '"'),
                'the refusal must name the missing field, got: ' + error.message);
            return true;
        });
    }
});

test('DoD 1: a base64 above 16 MB is E_TOO_LARGE, carrying the real size in bytes and chars', () => {
    const oversized = 'A'.repeat(MAX_BASE64_CHARS + 4);
    assert.throws(() => pickImageAnswer(MIME_PNG, 'big.png', oversized), (error) => {
        assert.match(error.message, /^E_TOO_LARGE: /);
        assert.ok(error.message.includes(decodedByteLength(oversized) + ' bytes'),
            'the refusal carries the decoded size, got: ' + error.message);
        assert.ok(error.message.includes((MAX_BASE64_CHARS + 4) + ' chars'),
            'and the base64 length it saw, got: ' + error.message);
        return true;
    });
});

test('DoD 1: exactly at the 16 MB ceiling is still accepted - the rule is "above", not "at"', () => {
    const atCeiling = 'A'.repeat(MAX_BASE64_CHARS);
    const answer = JSON.parse(pickImageAnswer(MIME_PNG, 'edge.png', atCeiling));
    assert.equal(answer.base64.length, MAX_BASE64_CHARS);
});

// ---------------------------------------------------------------------------
// The lookups that turn one picked picture into that answer
// ---------------------------------------------------------------------------

test('contract: a picker URI gives its media type, its file name and a name when the URI has none', () => {
    assert.equal(mimeTypeForPath('file://media/Photo/12/IMG_0042/IMG_0042.jpg'), 'image/jpeg');
    assert.equal(mimeTypeForPath('file://media/Photo/12/IMG_0042/IMG_0042.JPEG'), 'image/jpeg');
    assert.equal(mimeTypeForPath('file://media/Photo/1/a.png'), 'image/png');
    assert.equal(mimeTypeForPath('file://media/Photo/1/a.heic'), 'image/heic');
    assert.equal(mimeTypeForPath('file://media/Photo/1/a.webp'), 'image/webp');
    assert.equal(mimeTypeForPath('file://media/Photo/1/IMG_0001'), '',
        'no extension is no answer: guessing the format would put a wrong type on the note');
    assert.equal(mimeTypeForPath(''), '');

    assert.equal(fileNameForPath('file://media/Photo/12/IMG_0042/IMG_0042.jpg'), 'IMG_0042.jpg');
    assert.equal(fileNameForPath('file://media/Photo/12/IMG_0042/'), 'IMG_0042',
        'a trailing slash still names the folder the picture is in');
    assert.equal(fileNameForPath('file://media/Photo/1/a.jpg?x=1'), 'a.jpg');
    assert.equal(fileNameForPath(''), '');

    assert.equal(extensionForMime('image/jpeg'), 'jpg');
    assert.equal(extensionForMime('image/png'), 'png');
    assert.equal(extensionForMime('image/heic'), 'heic');
    assert.equal(extensionForMime('application/pdf'), '',
        'the table knows the image formats this channel carries and nothing else');

    assert.equal(pickedFileName('camera', MIME_JPEG, 1700000000000), 'pick-camera-1700000000000.jpg');
    assert.equal(pickedFileName('album', 'application/pdf', 42), 'pick-album-42',
        'an extension is added only when the media type has one, never invented');
});

test('DoD 5: only an empty selection is a cancel; one picture is not', () => {
    assert.equal(isCancelledSelection(0), true, 'the picker answered, the user chose nothing');
    assert.equal(isCancelledSelection(1), false);
    assert.equal(isCancelledSelection(2), false, 'the album picker is asked for one, but two is not a cancel');
});

// ---------------------------------------------------------------------------
// The pure half is self-contained (no `core/` module imports another), so the two shared facts it
// repeats - the ceiling and the decoded size - are compared against `kit-shape.ts` here. A copy
// nobody compares is how two halves of one channel start disagreeing.
// ---------------------------------------------------------------------------

test('contract: the ceiling and the decoded size agree with kit-shape.ts, byte for byte', async () => {
    const pick = await import(pathToFileURL(pickShapePath).href);
    assert.equal(pick.MAX_PICK_BASE64_CHARS, MAX_BASE64_CHARS,
        'the two modules must put the same ceiling on one picture');
    const payloads = ['', 'QQ==', 'QUI=', 'QUJD', 'QUJDRA==', 'A'.repeat(1024), 'A'.repeat(1025) + '=='];
    for (const payload of payloads) {
        assert.equal(pick.decodedByteLength(payload), decodedByteLength(payload),
            'the two copies of the decoded-length rule disagree on ' + JSON.stringify(payload.slice(0, 8)));
    }
});

// ---------------------------------------------------------------------------
// DoD 2 / DoD 3 / DoD 5 - the host half: the two pickers, read as text
// ---------------------------------------------------------------------------

test('DoD 2: the album branch opens the system photo picker for one image', () => {
    const source = code(pickImageHostPath);
    assert.match(source, /photoAccessHelper\.PhotoViewPicker|new photoAccessHelper\.PhotoViewPicker/,
        'the album path must use the system photo picker (§Permissions: no permission needed that way)');
    assert.match(source, /\.select\(/, 'and ask it to select');
    assert.match(source, /maxSelectNumber\s*=\s*1|maxSelectNumber:\s*1/,
        'one picture per call: the answer carries one image, so the picker may not hand over five');
    assert.match(source, /PhotoViewMIMETypes\.IMAGE_TYPE|IMAGE_TYPE/,
        'the album row offers pictures, not videos: this answer can only carry an image');
});

test('DoD 3: the camera branch opens the system camera picker in photo mode', () => {
    const source = code(pickImageHostPath);
    assert.match(source, /cameraPicker\.pick\(/, 'the camera path is the system camera picker (§Permissions: no permission)');
    assert.match(source, /PickerMediaType\.PHOTO/, 'photo mode, not video');
    assert.match(source, /CAMERA_POSITION_BACK|CAMERA_POSITION_FRONT/,
        'a picker profile needs a camera position; leaving it out is not the same request');
});

test('the stub is gone: PickImage.ets no longer answers E_UNAVAILABLE "not implemented"', () => {
    const source = code(pickImageHostPath);
    assert.equal(/not implemented yet/.test(source), false,
        'the T-12 stub text must not survive: a capability that answers "not built yet" is not built');
    assert.equal(/task T-13/.test(source), false, 'and neither should the note that named this task');
});

test('DoD 2/3: the picked URI is read as bytes and answered base64 - the picture never goes to a log', () => {
    const source = code(pickImageHostPath);
    assert.match(source, /fileIo\.openSync|fileIo\.open\(/, 'the URI has to be opened to be read');
    assert.match(source, /Base64Helper/, 'and encoded with the platform base64 helper (§Rules 4: standard alphabet)');
    assert.match(source, /pickImageAnswer\(/, 'the answer is built by the pinned pure function, not typed here');
    // §Rules: a base64 string in hilog is the security failure the contract names. The log lines
    // this file writes may carry a size, a media type or an error code - never the payload.
    const logged = source.split('\n').filter((line) => /console\.(info|error|warn)\(/.test(line));
    assert.ok(logged.length > 0, 'the host logs what it did, so the device evidence can be read');
    for (const line of logged) {
        assert.equal(/base64|\.base64|b64/i.test(line), false,
            'a log line must not carry the payload: ' + line.trim());
    }
});

test('DoD 5: a cancelled picker is E_CANCELLED, never E_INTERNAL and never a success', () => {
    const source = code(pickImageHostPath);
    assert.match(source, /E_CANCELLED/, 'the cancel has to have its own name (§Rules 5)');
    assert.match(source, /isCancelledSelection\(/, 'and be decided by the pinned rule, not by a comparison typed here');
    assert.match(source, /resultCode/, 'the camera picker reports a cancel through its result code');
    assert.equal(/E_CANCELLED[^:]*:\s*[\s\S]{0,40}E_INTERNAL/.test(source), false);
});

test('DoD 2/3: the pickers are called with a UIAbility context (§Rules 2)', () => {
    const source = code(pickImageHostPath);
    assert.match(source, /UIAbilityContext|common\.Context|getContext\(/,
        'the contract puts the system pickers in a UIAbility context; a picker started without one never opens');
});

// ---------------------------------------------------------------------------
// The page half: loaded by path, so a missing file fails the case that needs it
// ---------------------------------------------------------------------------

async function loadOverlay() {
    assert.ok(existsSync(overlayPath), 'the pick-image glue is missing: ' + overlayPath);
    return await import(pathToFileURL(overlayPath).href);
}

test('the page glue is an ES module Node can import, and importing it creates no page global', async () => {
    assert.equal('window' in globalThis, false, 'precondition: no window is up while the module is imported');
    const overlay = await loadOverlay();
    assert.equal(typeof overlay.install, 'function', 'the glue must export install()');
    assert.equal(typeof overlay.pickIntoNote, 'function', 'and the flow itself, so a unit case can drive it');
    assert.equal('__triliumHostApi' in globalThis, false, 'importing must not create a page global');
});

// ---------------------------------------------------------------------------
// DoD 7 - the two entries became the attach menu's two rows (task T-01)
// ---------------------------------------------------------------------------
//
// T-13 mounted two entries at the head of the editor's toolbar island, and T-31 moved them there from
// a `position: fixed` pill. T-01 removed both entries: the editor's attach menu already draws a
// "相机"/"Camera" row and an "图像"/"Image" row (`mobile_toolbar_items.ts`, `createAttachDropdown`,
// rendered by `toolbar_group_menu.tsx`), and this file answers those two rows instead of mounting
// controls of its own. Its 96px rail (`--tn-pick-rail`) and the `inset-inline-start` that kept the
// editor's toolbar clear of it went with them, so `46-pick-image.css` is prose from top to bottom.
//
// The three assertions that used to live here - the two entries exist, they are inside the island, a
// desktop page hides them - have no object any more. Each is asserted instead in the shape the DoD
// item now has, and each of those is a fact somebody can check from the file or from a driven page:
// the two rows name the contract's two sources and nothing else; a tap on a row asks the host for that
// row's source; a desktop page asks for nothing; and the file creates no `#tn-pick-*` node at all.

test('DoD 7: the attach menu\'s two picture rows name the contract\'s two sources and nothing else', async () => {
    const overlay = await loadOverlay();

    assert.equal(overlay.pictureRequestFor('相机'), SOURCE_CAMERA);
    assert.equal(overlay.pictureRequestFor('图像'), SOURCE_ALBUM);
    // The English labels of the same two rows (`t("Camera")`, `t("Image")`): one overlay, both languages.
    assert.equal(overlay.pictureRequestFor('Camera'), SOURCE_CAMERA);
    assert.equal(overlay.pictureRequestFor('Image'), SOURCE_ALBUM);
    // A label arrives as `textContent`, so one that wraps or is padded is the same row, not an unknown one.
    assert.equal(overlay.pictureRequestFor(' 相 机\n'), SOURCE_CAMERA);
    assert.equal(overlay.pictureRequestFor('图像 '), SOURCE_ALBUM);

    // The menu's other two rows open the file browser themselves and must stay untouched, and so must
    // everything that is not a row at all.
    for (const other of ['附加并嵌入文件', 'Attach and embed file', '以链接形式附加文件',
        'Attach file as a link', '', '   ', null, undefined, 3]) {
        assert.equal(overlay.pictureRequestFor(other), '',
            JSON.stringify(other) + ' must ask for no picture: only the two rows of §C1 do');
    }
});

test('DoD 7: a tap on each picture row asks the host for that row\'s own source on a phone layout', async () => {
    const overlay = await loadOverlay();
    const asks = [];
    const inserted = [];
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: {
            pickImage: async (request) => {
                asks.push(request.source);
                return { mimeType: MIME_PNG, fileName: 'p.png', base64: THREE_BYTES };
            }
        },
        insert: async (file) => { inserted.push(file); },
        log: silentLog
    });

    const cameraTap = page.tap(page.rows['相机'].span);
    await settle();
    const albumTap = page.tap(page.rows['图像'].span);
    await settle();

    assert.deepEqual(asks, ['camera', 'album'],
        'each row asks for its own source, in the contract\'s spelling');
    assert.equal(cameraTap.prevented, 1, 'the camera tap is claimed, so the file input behind that row never runs');
    assert.equal(cameraTap.stopped, 1, 'and it goes no further: the row\'s own handler must not see it');
    assert.equal(albumTap.prevented, 1, 'the same for the album row');
    assert.equal(albumTap.stopped, 1);
    assert.equal(inserted.length, 2, 'and both pictures reached the note');
    handle.destroy();
});

test('DoD 7: a tap on any other row of the menu is left exactly as it was', async () => {
    const overlay = await loadOverlay();
    const asks = [];
    const page = makeMenuPage({ rows: ['相机', '附加并嵌入文件'] });
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async (request) => { asks.push(request.source); return null; } },
        insert: async () => { },
        log: silentLog
    });

    const otherTap = page.tap(page.rows['附加并嵌入文件'].span);
    await settle();
    assert.deepEqual(asks, [], 'a row this file does not answer for asks for nothing');
    assert.equal(otherTap.prevented, 0, 'and keeps its default action: that row opens the file browser itself');
    assert.equal(otherTap.stopped, 0, 'and its event is not swallowed');

    // A node of the same label class outside the menu the app drew - a toolbar label, a settings row -
    // is not a menu row, so a tap on it is not a request for a picture either.
    const strayTap = page.tap(menuNode('toolbar-group-menu-label', '相机'));
    await settle();
    assert.deepEqual(asks, [], 'a label outside .tn-dropdown-menu must not reach the picker');
    assert.equal(strayTap.prevented, 0, 'nor be claimed');
    handle.destroy();
});

test('DoD 7: on a desktop page (no body.mobile) no row asks for anything', async () => {
    const overlay = await loadOverlay();
    const asks = [];
    const page = makeMenuPage({ mobile: false, rows: ['相机', '图像'] });
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async (request) => { asks.push(request.source); return null; } },
        insert: async () => { },
        log: silentLog
    });

    const tap = page.tap(page.rows['相机'].span);
    await settle();

    assert.deepEqual(asks, [], 'the system pickers are the phone layout\'s; a desktop page keeps upstream\'s form');
    assert.equal(tap.prevented, 0, 'so the row\'s own file input keeps its default action there');
    assert.equal(tap.stopped, 0);
    handle.destroy();
});

test('DoD 7: the glue creates no #tn-pick-* node and mounts nothing into the page', async () => {
    const overlay = await loadOverlay();
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async () => null },
        insert: async () => { },
        log: silentLog
    });

    assert.equal(page.created.length, 0,
        'install() asked the document for ' + page.created.length + ' element(s): the two rows are the ' +
        'app\'s own, and this file mounts nothing');
    const mounted = collectIds(page.body).filter((id) => id.startsWith('tn-pick'));
    assert.deepEqual(mounted, [], 'the page carries no #tn-pick-* node: the toolbar entries are gone');

    assert.equal(typeof handle.destroy, 'function', 'install() still hands back the one thing it made');
    assert.equal(page.listenerCount(), 1, 'which is one capturing click listener on the document');
    handle.destroy();
    assert.equal(page.listenerCount(), 0, 'and destroy() takes it away again');

    const source = code(overlayPath);
    assert.equal(/tn-pick/.test(source), false,
        'the code names no #tn-pick-* id any more, so no id can be created from it');
    assert.equal(/createElement|appendChild|insertBefore|innerHTML/.test(source), false,
        'the file creates no DOM node at all: a mount would need one of these');
});

test('DoD 7: 46-pick-image.css dresses no entry any more - no rail, no offset, no id', () => {
    const css = code(join(repoRoot, 'compatibility', 'overlay', 'standalone', '46-pick-image.css'));

    for (const needle of ['--tn-pick-rail', 'inset-inline-start', 'tn-pick']) {
        assert.equal(css.includes(needle), false,
            '46-pick-image.css still declares ' + JSON.stringify(needle) + ': the entries it reserved ' +
            'room for do not exist, and a rail nothing sits in is a hole in the editor\'s toolbar');
    }

    // The finder above is not blind: it sees the same three needles in a sample of what this file held
    // before T-01 removed the entries, so the three "absent" results above mean absent, not unseen.
    const sample = 'body.mobile #tn-pick-camera { --tn-pick-rail: max(96px, 10vw); inset-inline-start: var(--tn-pick-rail); }';
    for (const needle of ['--tn-pick-rail', 'inset-inline-start', 'tn-pick']) {
        assert.ok(sample.includes(needle), 'the finder cannot see ' + JSON.stringify(needle) + ' in its own sample');
    }
});

// ---------------------------------------------------------------------------
// DoD 5 - a cancel is not a failure
// ---------------------------------------------------------------------------

test('DoD 5: a cancelled pick inserts nothing, says nothing as a failure and does not throw', async () => {
    const overlay = await loadOverlay();
    const inserted = [];
    const lines = [];
    const log = {
        info: (text) => { lines.push(String(text)); },
        error: (text) => { lines.push(String(text)); },
        warn: (text) => { lines.push(String(text)); }
    };
    const answerCancelled = async () => { throw new Error('E_CANCELLED: the user closed the album picker'); };

    const outcome = await overlay.pickIntoNote('album', {
        window: makeWindow(makeMenuPage()),
        kit: { pickImage: answerCancelled },
        insert: async (file) => { inserted.push(file); },
        log
    });

    assert.deepEqual(outcome, { inserted: false, cancelled: true, reason: '' },
        'a cancel is its own outcome: nothing was inserted and nothing went wrong');
    assert.equal(inserted.length, 0, 'no attachment, no editor call');
    assert.match(lines[0] ?? '', /cancelled/,
        'the one line the page writes says the row was cancelled; got: ' + JSON.stringify(lines));
    assert.deepEqual(lines.filter((line) => /failed/.test(line)), [],
        'and a cancel is not reported as a failure: ' + JSON.stringify(lines));

    // The same through the menu row itself: a tap on 图像 asks the host, gets a cancel, and stays quiet.
    const page = makeMenuPage({ rows: ['图像'] });
    const tapped = [];
    const tapLines = [];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: answerCancelled },
        insert: async (file) => { tapped.push(file); },
        log: {
            info: (text) => { tapLines.push(String(text)); },
            error: (text) => { tapLines.push(String(text)); },
            warn: (text) => { tapLines.push(String(text)); }
        }
    });

    page.tap(page.rows['图像'].span);
    await settle();
    assert.deepEqual(tapped, [], 'the same through the row: a cancel puts nothing in the note');
    assert.deepEqual(tapLines.filter((line) => /failed/.test(line)), [],
        'and says nothing about a failure: ' + JSON.stringify(tapLines));
    handle.destroy();
});

test('DoD 5: a real failure does say so, by its own name', async () => {
    const overlay = await loadOverlay();
    const failing = async () => { throw new Error('E_UNAVAILABLE: the camera is not available here'); };

    const outcome = await overlay.pickIntoNote('camera', {
        window: makeWindow(makeMenuPage()),
        kit: { pickImage: failing },
        insert: async () => { },
        log: silentLog
    });
    assert.equal(outcome.inserted, false);
    assert.equal(outcome.cancelled, false);
    assert.match(outcome.reason, /^E_UNAVAILABLE: /,
        'a real failure comes back named, got: ' + outcome.reason);

    // And through the row: the page's log carries the same name, so the failure is not swallowed by
    // the tap that started it (the banner that used to carry it dressed an entry that no longer exists).
    const page = makeMenuPage({ rows: ['相机'] });
    const lines = [];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: failing },
        insert: async () => { },
        log: {
            info: (text) => { lines.push(String(text)); },
            error: (text) => { lines.push(String(text)); },
            warn: (text) => { lines.push(String(text)); }
        }
    });

    page.tap(page.rows['相机'].span);
    await settle();

    const said = lines.find((line) => /failed/.test(line)) ?? '';
    assert.match(said, /E_UNAVAILABLE/,
        'the page carries the host\'s own name, so the reader can act on it; got: ' + JSON.stringify(lines));
    handle.destroy();
});

// ---------------------------------------------------------------------------
// DoD 6 - the page does not keep the base64
// ---------------------------------------------------------------------------

test('DoD 6: the answer becomes a Blob at once, with the picture\'s own bytes and type', async () => {
    const overlay = await loadOverlay();
    const doc = makePage({ mobile: true });
    const files = [];
    const outcome = await overlay.pickIntoNote('camera', {
        window: makeWindow(doc),
        kit: { pickImage: async () => ({ mimeType: MIME_JPEG, fileName: 'IMG_0042.jpg', base64: THREE_BYTES }) },
        insert: async (file) => { files.push(file); },
        log: silentLog
    });

    assert.equal(outcome.inserted, true);
    assert.equal(files.length, 1, 'one picture, one insert');
    const file = files[0];
    assert.equal(file instanceof File, true, 'the editor takes a File, not a string');
    assert.equal(file.type, 'image/jpeg', 'the media type travels with it');
    assert.equal(file.name, 'IMG_0042.jpg', 'and so does the name the picker gave');
    assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0x41, 0x42, 0x43],
        'the bytes on the far side are the picture');
});

test('DoD 6: nothing reachable afterwards holds the base64 string', async () => {
    const overlay = await loadOverlay();
    const doc = makePage({ mobile: true });
    // A payload distinctive enough that finding it anywhere is a real finding.
    const payload = 'Tl9waWNrX2ltYWdlX3BheWxvYWRfZm9yX1QtMTNfVGVzdA==';
    const outcome = await overlay.pickIntoNote('camera', {
        window: makeWindow(doc),
        kit: { pickImage: async () => ({ mimeType: MIME_PNG, fileName: 'p.png', base64: payload }) },
        insert: async () => { },
        log: silentLog
    });

    assert.equal(outcome.inserted, true);
    assert.equal(deepFinds(outcome, payload), false,
        'the returned outcome must not carry the payload back to any caller that keeps it');
    for (const [name, value] of Object.entries(overlay)) {
        assert.equal(deepFinds(value, payload), false,
            'the exported ' + name + ' still references the base64: the page would hold the picture twice');
    }
    assert.equal(doc.body.collectText().includes(payload), false, 'and the page text never shows it');
});

test('DoD 6: the glue keeps no module-level state at all, so no base64 can outlive the call', () => {
    const source = code(overlayPath);
    assert.equal(/^(?:let|var)\s/m.test(source), false,
        'a module-scope `let`/`var` is where a base64 would survive the call that received it; ' +
        'this file has none');
    const mentions = source.match(/\.base64/g) ?? [];
    assert.equal(mentions.length, 1,
        'the answer\'s base64 is read in exactly one place - the conversion to a Blob - so it cannot ' +
        'be copied into anything that outlives it; found ' + mentions.length + ' place(s)');
    assert.match(source, /base64ToBlob\(/, 'and that one place uses the shared helper of 40-bridge-kit.js');
});

test('DoD 6: the file reaches the open note through the editor\'s own image upload', async () => {
    const overlay = await loadOverlay();
    const doc = makePage({ mobile: true });
    const executed = [];
    const editor = { execute: (name, options) => { executed.push({ name, options }); } };
    const win = makeWindow(doc, {
        glob: { appContext: { tabManager: { getActiveContext: () => ({ getTextEditor: async () => editor }) } } }
    });

    const outcome = await overlay.pickIntoNote('album', {
        window: win,
        kit: { pickImage: async () => ({ mimeType: MIME_PNG, fileName: 'p.png', base64: THREE_BYTES }) },
        log: silentLog
    });

    assert.equal(outcome.inserted, true, 'with no insert injected the glue finds the open note itself');
    assert.equal(executed.length, 1);
    assert.equal(executed[0].name, 'uploadImage',
        'the editor\'s image command stores the picture as an attachment of the note and inserts it, ' +
        'which is what makes it survive a restart');
    assert.equal(Array.isArray(executed[0].options.file), true, 'it takes a list of files');
    assert.equal(executed[0].options.file[0].name, 'p.png');
});

test('DoD 6: with no text editor open the answer is a named failure, not a crash', async () => {
    const overlay = await loadOverlay();
    const doc = makePage({ mobile: true });
    const win = makeWindow(doc, { glob: { appContext: { tabManager: { getActiveContext: () => null } } } });

    const outcome = await overlay.pickIntoNote('camera', {
        window: win,
        kit: { pickImage: async () => ({ mimeType: MIME_PNG, fileName: 'p.png', base64: THREE_BYTES }) },
        log: silentLog
    });

    assert.equal(outcome.inserted, false);
    assert.equal(outcome.cancelled, false);
    assert.match(outcome.reason, /^E_UNAVAILABLE: /,
        'a build with no editor to insert into is a named answer, got: ' + outcome.reason);
});

// ---------------------------------------------------------------------------
// A page small enough to drive from a unit case
// ---------------------------------------------------------------------------

/** Waits for the microtask queue to drain, so a fire-and-forget tap handler has finished. */
function settle() {
    return new Promise((done) => setImmediate(done));
}

/** A logger that says nothing, so a passing run stays readable. */
const silentLog = { info() { }, error() { }, warn() { } };

/**
 * Whether `needle` is reachable from `value`, depth-first, and never throwing on a proxy, a
 * function or a cycle. Only plain data is walked: a function's closure is not reachable from here,
 * which is why the "no module-level state" case above exists beside this one.
 */
function deepFinds(value, needle, seen = new Set()) {
    if (typeof value === 'string') {
        return value.includes(needle);
    }
    if (value === null || typeof value !== 'object') {
        return false;
    }
    if (seen.has(value)) {
        return false;
    }
    seen.add(value);
    if (value instanceof Map) {
        for (const [key, item] of value) {
            if (deepFinds(key, needle, seen) || deepFinds(item, needle, seen)) {
                return true;
            }
        }
        return false;
    }
    if (value instanceof Set) {
        for (const item of value) {
            if (deepFinds(item, needle, seen)) {
                return true;
            }
        }
        return false;
    }
    for (const key of Object.keys(value)) {
        let child;
        try {
            child = value[key];
        } catch (error) {
            continue;
        }
        if (deepFinds(child, needle, seen)) {
            return true;
        }
    }
    return false;
}

/** One element: children, attributes, a class name, text, styles and listeners. */
function makeElement(tag) {
    return {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        hidden: false,
        children: [],
        parentNode: null,
        attributes: {},
        listeners: {},
        style: {},
        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        setAttribute(name, value) {
            this.attributes[name] = String(value);
            if (name === 'id') {
                this.id = String(value);
            }
        },
        getAttribute(name) {
            return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
        },
        addEventListener(type, handler) {
            (this.listeners[type] ??= []).push(handler);
        },
        removeEventListener(type, handler) {
            this.listeners[type] = (this.listeners[type] ?? []).filter((known) => known !== handler);
        },
        dispatch(type, event) {
            for (const handler of [...(this.listeners[type] ?? [])]) {
                handler(event);
            }
        },
        /** Every text node under this element, as one string - what a screenshot would show. */
        collectText() {
            let text = this.textContent ?? '';
            for (const child of this.children) {
                text += ' ' + child.collectText();
            }
            return text;
        }
    };
}

/** A document whose body has (or does not have) the `mobile` class upstream sets. */
function makePage({ mobile = true } = {}) {
    const doc = {
        baseURI: 'http://127.0.0.1:19281/index.html',
        body: makeElement('body'),
        listeners: {}
    };
    doc.body.classList = { contains: (name) => name === 'mobile' && mobile };
    doc.createElement = (tag) => makeElement(tag);
    doc.getElementById = (id) => findById(doc.body, id);
    return doc;
}

/**
 * One node of the app's own attach menu (`toolbar_group_menu.tsx`: `Menu` + `MenuRows`), carrying the
 * three things the glue's `pictureRowOf()` reads: `classList.contains`, `textContent`, `parentElement`.
 */
function menuNode(classes, text = '') {
    const node = {
        className: classes,
        textContent: text,
        children: [],
        parentElement: null,
        classList: { contains: (name) => String(node.className).split(/\s+/).includes(name) },
        appendChild(child) {
            child.parentElement = node;
            node.children.push(child);
            return child;
        }
    };
    return node;
}

/**
 * One tappable row of that menu, as upstream draws it:
 * `div.tn-dropdown-menu > li.dropdown-item > span.toolbar-group-menu-label`, and the span a tap lands on.
 */
function menuRow(label) {
    const menu = menuNode('tn-dropdown-menu');
    const row = menuNode('dropdown-item', label);
    const span = menuNode('toolbar-group-menu-label', label);
    menu.appendChild(row);
    row.appendChild(span);
    return { menu, row, span };
}

/**
 * A page carrying the attach menu, and a document that keeps the listeners `install()` adds so a tap
 * can be handed to them by hand. `created` collects every element the glue asks the document to make,
 * which is where a mount would show up; `listenerCount()` is what `install()`/`destroy()` add and take
 * away. `rows` are the menu rows this page draws, by their words.
 */
function makeMenuPage({ mobile = true, rows = ['相机', '图像'] } = {}) {
    const created = [];
    const listeners = [];
    const doc = {
        baseURI: 'http://127.0.0.1:19281/index.html',
        body: makeElement('body'),
        created,
        rows: {},
        listenerCount: () => listeners.length,
        addEventListener(type, handler, options) {
            listeners.push({ type, handler, options });
        },
        removeEventListener(type, handler) {
            const at = listeners.findIndex((known) => known.type === type && known.handler === handler);
            if (at !== -1) {
                listeners.splice(at, 1);
            }
        },
        createElement(tag) {
            const node = makeElement(tag);
            created.push(node);
            return node;
        },
        getElementById: (id) => findById(doc.body, id),
        /** Hands one tap to every click listener `install()` added - capture phase and all. */
        tap(target) {
            const event = {
                target,
                prevented: 0,
                stopped: 0,
                preventDefault() { this.prevented += 1; },
                stopPropagation() { this.stopped += 1; }
            };
            for (const known of [...listeners].filter((candidate) => candidate.type === 'click')) {
                known.handler(event);
            }
            return event;
        }
    };
    doc.body.classList = { contains: (name) => name === 'mobile' && mobile };
    for (const label of rows) {
        doc.rows[label] = menuRow(label);
    }
    return doc;
}

/** Every `id` attribute under `node`, depth-first - what a `#tn-pick-*` mount would leave behind. */
function collectIds(node, into = []) {
    const id = typeof node.getAttribute === 'function' ? node.getAttribute('id') : undefined;
    if (typeof id === 'string' && id.length > 0) {
        into.push(id);
    }
    for (const child of node.children ?? []) {
        collectIds(child, into);
    }
    return into;
}

/** Depth-first search for an id, which is what `getElementById` does for the nodes we mount. */
function findById(node, id) {
    if (node.getAttribute && node.getAttribute('id') === id) {
        return node;
    }
    for (const child of node.children ?? []) {
        const found = findById(child, id);
        if (found) {
            return found;
        }
    }
    return null;
}

/** A window whose `glob` the case can shape (the editor route is reached through it). */
function makeWindow(page, { glob = {} } = {}) {
    return {
        document: page,
        location: { origin: 'http://127.0.0.1:19281' },
        glob,
        addEventListener() { },
        removeEventListener() { }
    };
}
