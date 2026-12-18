# MANABI reliability repair

This is a focused repair on the existing single-file lesson and exam app, based on audited commit `cc19fd5`. Open the revised `index.html` in a browser. The authored course content and protected paper payloads are byte-for-byte unchanged.

- Adds manually reviewed EN/DE aliases to 48 vocabulary entries without changing answer normalization or exam keys.
- Rejects progress writes from tabs loaded before another tab changed the saved state. Reload this tab when prompted; it does not attempt to merge stale progress. Close or refresh any tabs that are still running the older build after an upgrade.
- English backup imports validate a staged replacement and verify persistence before swapping the in-memory state. Existing German imports also use the shared write guard.
- New ordinary vocabulary-listening sets omit isolated ambiguous words, and ordinary sets omit audio tasks when a local Japanese voice is unavailable. Saved items can be skipped without being graded. Protected papers and their playback rules are unchanged.
- Typed practice drafts are debounced and flushed on explicit pause and page hide. Setup now describes pause/resume correctly and shows one skip link per language.

## Verify

```sh
npm ci
npm test
```

The test fixture serves the exact local HTML to Chromium and uses isolated sample state. Portable Chromium is bundled as a development dependency for Linux, or set `CHROMIUM_PATH` to an installed browser executable. Test coverage includes storage write failure, two-tab progress conflicts, non-audio practice, mocked voice discovery, and mock resumption. It does not certify playback quality on a physical device or complete linguistic coverage of all prompts.

## Browser storage fallback

Normal storage continues to use the existing MANABI key. If the origin's Web Storage quota is exceeded or access is denied, MANABI uses its own IndexedDB database when possible. The existing key and other apps' storage are not cleared. Storage commits are revision-checked; the UI waits on IndexedDB before confirming imports or pause. If both stores are blocked, export from the still-open tab. After updating, reload other MANABI tabs so older code is no longer writing to the legacy key. IndexedDB is still browser-local, not cloud sync.

## English and German layout

The four main destinations, wordbook, reference views, settings and protected mock overviews use one shared screen structure. Language changes keep the current destination; wordbook and reference filters are carried over, as are unchecked sections and the timer choice in mock setup. A running protected attempt keeps its original language until submission. Historical legacy sessions remain resumable with their original data and presentation.
