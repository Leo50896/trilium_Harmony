# ArkWeb capability notes (what the M1 probes measured)

This file records the platform facts this app is built on, so that a later reader does not
have to re-derive them from a job folder that no longer exists. The M1 probes measured them
on the HarmonyOS emulator; they were not read from documentation.

- Device: emulator `127.0.0.1:5555`, HarmonyOS `7.0.0.107`, API 26, ArkWeb `7.0.0.105`
  (`Chrome/144.0.0.0 … ArkWeb/7.0.0.105` in the user agent).
- Measured on 2026-11-16 and 2026-11-17 by the M1 probe tasks (T-01, T-19, T-20).
- **One physical device was checked on 2026-11-17, and only for "does it install and boot":** Huawei phone `8AZUT26915005580`, HAP 106.5 MB. The loopback origin, `isSecureContext: true`, `swController: true` and the absence of an error overlay all hold there too, and cold start was **873-1088 ms** (the emulator measured 2271 ms). Touch targets, the soft keyboard, dark mode, the back gesture and sync were **not** re-run on the device, and this build is debug-signed and installs only on that device. `qa/gaps.md` G3 records the rest of the gap.


Terms used below: **OPFS** is the Origin Private File System, the browser's private file
storage for one origin; **secure context** is an origin the platform treats as trustworthy,
which is what unlocks storage, workers and wasm; **HAP** is the HarmonyOS app package;
**loopback address** is an address on the device itself (`127.0.0.1`).

## What ArkWeb can do, by origin

| Capability | `https://` origin | `trilium://localhost` (custom scheme) | `http://127.0.0.1:<port>` |
| --- | --- | --- | --- |
| Secure context | yes | yes (`isSecureContext` true, origin is standard) | yes |
| Dedicated Worker | yes | yes | yes |
| OPFS (`navigator.storage.getDirectory`) | yes | **no — `SecurityError`** | yes |
| `createSyncAccessHandle` (worker) | yes | untestable (no directory handle) | yes, writes and reads back |
| WebAssembly | yes | yes | yes |
| Web Locks | yes | yes | yes |
| Service Worker | not measured here | **no — `TypeError`: the protocol is not supported** | yes; needs the script at the root |
| `StorageManager.persist()` | returns `false` | returns `false` | returns `false` |

The `https://` column was measured on a public mirror of the app
(`https://trilium-app.pages.dev/`), whose exact build version we could not confirm. It proves
what ArkWeb can do on an https origin, not what our bundle does.

Two different refusals hide behind "no Service Worker", and only one of them is fixable:

- On the **custom scheme** the platform refuses the protocol itself:
  `TypeError: Failed to register a ServiceWorker: The URL protocol of the current origin
  ('trilium://localhost') is not supported.` No header, no path change, no flag rescues it.
- On the **loopback origin** the refusal was only a scope ceiling. A service worker script
  served under `/probe/` may not claim `scope: "/"`
  (`SecurityError … max scope allowed ('/probe/')`); serving `sw.js` from the root removes
  the limit. The probe page that produced that measurement has since been removed from the
  app, but the measurement stands.

The custom-scheme OPFS refusal does not depend on `customizeSchemes.isSecure`: with
`isSecure` `true` and `false` the call fails with the identical `SecurityError`. The scheme
is refused storage, not merely distrusted.

## Consequences this app depends on

1. **The app is served from `http://127.0.0.1:19281`**, by a minimal read-only HTTP server
   inside the app (`entry/src/main/ets/host/AssetHttpServer.ets`). The custom-scheme route is
   kept in the code as a comparison but is not used.

2. **The port is pinned to 19281 and must never be `0`.** The origin includes the port. OPFS
   and the service worker are partitioned by origin, so a system-picked port gives every
   launch a fresh origin. That loses the database without any error. The first T-20 run hit
   exactly that (port 35151, then 33133, and the app came back to the first-run wizard with
   no message). If 19281 cannot be bound, the app fails loudly instead of falling back.

3. **`sw.js` must be served from the root.** The engine registers `./sw.js` with
   `scope: "/"`, and a script under any subpath caps the scope at that subpath. No
   `Service-Worker-Allowed` header is added; serving from the root makes it unnecessary.

4. **Local API traffic (`/api/…`) is answered by the app's own service worker**
   (`rawfile/standalone/sw.js`), never by the native side. If such a request ever reaches
   the static server, it answers 404 and logs `[HTTP] sw-missing <url>`. Without that line
   the only symptom would be a page that renders while every image is broken.

5. **Persistence is best-effort.** `persist()` returned `false` on all three origins we tried
   (measured). We did not observe an eviction on this device; the platform states that
   storage without a persisted grant may be cleared under pressure. Treat backups as
   necessary.

6. **The `Host` header is checked by exact string equality** with `127.0.0.1:19281`. Any other
   value gets 403, which closes the DNS-rebinding path to the static bundle. A normal cold
   start logs zero such refusals, so ArkWeb sends the expected value.

## Measured performance (emulator)

| Item | Value |
| --- | --- |
| Cold start, shipped build (final, after the Host-header and path hardening) | **2271 ms** |
| Cold start, earlier hardening round | 2313 ms |
| Cold start, first build that no longer preloaded the public mirror | 2392 ms |
| Cold start, build that still preloaded the public mirror | 4634–5270 ms (on the page that reached `swController: true`; the first paint of that build was 3162–4009 ms) |
| `pnpm install` (upstream monorepo, Node 24.14.1 from DevEco) | 6m33s, +2370 packages |
| `pnpm --filter standalone build` | 42.79 s |
| Web bundle in `rawfile/standalone/` | 2551 files, 105.7 MB |
| Signed HAP | 106.4 MB |

## Related decisions (restated here)

- **Page-loading route:** the app loads itself from a loopback HTTP origin, not from a custom
  scheme. A custom scheme was rejected because OPFS is refused there, which is fatal for a
  SQLite-backed notebook.
- **Probe order:** capabilities were probed in segments, and a segment ran only when the one
  before it was green. A red capability probe stopped the chain rather than being papered
  over.
- **Local API traffic:** `/api/…` is answered by the app's own service worker, never by the
  native side (see consequence 4 above).

The full decision records (ADRs 0001, 0007, 0009) lived in the job's docs folder and do not
survive the job; the three statements above are the durable part.
