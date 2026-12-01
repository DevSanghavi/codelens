/* ==========================================================
   CodeLens — storage.js
   The "database" of CodeLens. It keeps saved sessions inside the
   visitor's own browser (localStorage) as JSON text, and can
   export them to a .json file and import them back.

   Nothing is sent to a server. There is no backend.

   Units used here:
     Unit 5  JSON.stringify(), JSON.parse(), validating data, the .json file format
     Unit 2  arrays, objects, loops, functions, try/catch, regular expressions
     Unit 3  the window "storage" event (other tabs), events

   Public API (global object CodeLensStorage):
     save(input)               -> { ok, session | error }
     list()                    -> sessions, newest first
     get(id)                   -> session | null
     update(id, { title, starred })
     remove(id)                -> { session, index } | null
     restore(session, index)   -> used by Undo
     clear()
     stats()                   -> { count, starred, avgScore, bytes, ... }
     exportAll(ids?) / exportOne(id)    -> JSON text
     parseImport(text)         -> { ok, sessions, invalid, ... }   (changes nothing)
     countNew(sessions)        -> how many are not saved yet
     importSessions(sessions, "merge" | "replace")
     onChange(fn)              -> run fn when the data changes (also in other tabs)
   ========================================================== */
(function (global) {
    "use strict";

    var KEY = "codelens-sessions";
    var VERSION = 1;
    var MAX_SESSIONS = 200;
    var MAX_CODE_CHARS = 300000;
    var MAX_IMPORT_ITEMS = 5000;
    var QUOTA_BYTES = 5 * 1024 * 1024; /* most browsers allow about 5 MB */
    var LANGS = ["js", "jsx", "html", "json", "pug"];

    var listeners = [];
    var memoryText = null; /* used when localStorage is blocked */
    var useMemory = false;
    var lastError = null;

    /* ---------- is localStorage available? ---------- */
    function probe() {
        try {
            var k = "__codelens_probe__";
            localStorage.setItem(k, "1");
            localStorage.removeItem(k);
            return true;
        } catch (e) {
            return false;
        }
    }
    useMemory = !probe();

    /* ---------- small helpers ---------- */
    function uid() {
        return (
            "s" +
            Date.now().toString(36) +
            Math.random().toString(36).slice(2, 6)
        );
    }

    function hash(text) {
        /* djb2: a quick fingerprint of the code */
        var h = 5381;
        for (var i = 0; i < text.length; i++) {
            h = ((h << 5) + h + text.charCodeAt(i)) | 0;
        }
        return (h >>> 0).toString(36);
    }

    function cleanText(value, max) {
        if (typeof value !== "string") {
            return "";
        }
        return value
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, max);
    }

    function whole(value, min, max, fallback) {
        var n = Number(value);
        if (typeof value === "boolean" || value === null || !isFinite(n)) {
            return fallback;
        }
        return Math.min(max, Math.max(min, Math.round(n)));
    }

    function oneOf(value, allowed, fallback) {
        return allowed.indexOf(value) !== -1 ? value : fallback;
    }

    function signature(s) {
        return (
            s.language +
            "|" +
            s.created +
            "|" +
            s.code.length +
            "|" +
            hash(s.code)
        );
    }

    function emit() {
        listeners.slice().forEach(function (fn) {
            try {
                fn();
            } catch (e) {
                /* a faulty listener must not break saving */
            }
        });
    }

    /* ---------- cleaning: we never trust data, even our own ---------- */
    function cleanSummary(raw) {
        if (!raw || typeof raw !== "object") {
            return null;
        }
        return {
            score: whole(raw.score, 0, 100, 0),
            errors: whole(raw.errors, 0, 1000000, 0),
            warnings: whole(raw.warnings, 0, 1000000, 0),
            tips: whole(raw.tips, 0, 1000000, 0),
            total: whole(raw.total, 0, 3000000, 0),
            lines: whole(raw.lines, 0, 10000000, 0),
        };
    }

    function cleanConvert(raw) {
        if (!raw || typeof raw !== "object") {
            return null;
        }
        var mode =
            typeof raw.mode === "string" &&
            /^[a-z]{2,6}-[a-z]{2,6}$/.test(raw.mode)
                ? raw.mode
                : null;
        if (!mode) {
            return null;
        }
        return {
            mode: mode,
            label: cleanText(raw.label, 60) || mode,
            ok: raw.ok === true,
            outputLines: whole(raw.outputLines, 0, 10000000, 0),
        };
    }

    function cleanSession(raw, now) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
            return null;
        }
        if (typeof raw.code !== "string") {
            return null;
        }
        var created = whole(raw.created, 0, 8640000000000000, now);
        var session = {
            id:
                typeof raw.id === "string" && /^[\w-]{3,40}$/.test(raw.id)
                    ? raw.id
                    : null,
            title: cleanText(raw.title, 120) || "Untitled session",
            kind: raw.kind === "convert" ? "convert" : "check",
            language: oneOf(raw.language, LANGS, "js"),
            languageChoice: oneOf(
                raw.languageChoice,
                ["auto"].concat(LANGS),
                "auto",
            ),
            code: raw.code.slice(0, MAX_CODE_CHARS),
            created: created,
            updated: whole(raw.updated, 0, 8640000000000000, created),
            starred: raw.starred === true,
            summary: cleanSummary(raw.summary),
            convert: cleanConvert(raw.convert),
        };
        return session;
    }

    /* ---------- reading and writing ---------- */
    function readRaw() {
        return useMemory ? memoryText : localStorage.getItem(KEY);
    }
    function writeRaw(text) {
        if (useMemory) {
            memoryText = text;
        } else {
            localStorage.setItem(KEY, text);
        }
    }

    function read() {
        var raw = null;
        try {
            raw = readRaw();
        } catch (e) {
            raw = null;
        }
        if (!raw) {
            return { version: VERSION, sessions: [] };
        }
        try {
            var db = JSON.parse(raw);
            if (db && Array.isArray(db.sessions)) {
                var now = Date.now(),
                    list = [];
                db.sessions.forEach(function (item) {
                    var s = cleanSession(item, now);
                    if (s && s.id) {
                        list.push(s);
                    }
                });
                return { version: VERSION, sessions: list };
            }
        } catch (e) {
            /* fall through to the recovery code */
        }

        try {
            /* corrupted: keep one backup copy, start fresh */
            if (!useMemory && !localStorage.getItem(KEY + "-backup")) {
                localStorage.setItem(KEY + "-backup", raw);
            }
        } catch (e) {
            /* ignore */
        }
        lastError =
            "The saved history could not be read. A backup copy was kept.";
        return { version: VERSION, sessions: [] };
    }

    function write(db) {
        var text = JSON.stringify({ version: VERSION, sessions: db.sessions });
        try {
            writeRaw(text);
        } catch (e) {
            return {
                ok: false,
                error: "Your browser storage is full or blocked. Export your sessions and delete some, then try again.",
            };
        }
        emit();
        return { ok: true };
    }

    function oldestUnstarred(list) {
        var best = -1;
        list.forEach(function (s, i) {
            if (!s.starred && (best === -1 || s.updated < list[best].updated)) {
                best = i;
            }
        });
        return best;
    }

    function trimToLimit(list) {
        var dropped = 0;
        while (list.length > MAX_SESSIONS) {
            var i = oldestUnstarred(list);
            if (i === -1) {
                break;
            }
            list.splice(i, 1);
            dropped++;
        }
        return dropped;
    }

    /* ---------- the public functions ---------- */
    function save(input) {
        if (
            input &&
            typeof input.code === "string" &&
            input.code.length > MAX_CODE_CHARS
        ) {
            return {
                ok: false,
                error:
                    "That code is too long to save (the limit is " +
                    MAX_CODE_CHARS.toLocaleString() +
                    " characters).",
            };
        }
        var now = Date.now();
        var s = cleanSession(input, now);
        if (!s || !s.code.trim()) {
            return { ok: false, error: "There is no code to save." };
        }

        var db = read();
        if (
            db.sessions.length >= MAX_SESSIONS &&
            oldestUnstarred(db.sessions) === -1
        ) {
            return {
                ok: false,
                error:
                    "You have " +
                    MAX_SESSIONS +
                    " starred sessions. Remove a star or delete one first.",
            };
        }
        s.id = uid();
        s.created = now;
        s.updated = now;
        db.sessions.push(s);
        trimToLimit(db.sessions);

        var result = write(db);
        return result.ok ? { ok: true, session: s } : result;
    }

    function list() {
        return read().sessions.sort(function (a, b) {
            return b.updated - a.updated;
        });
    }

    function get(id) {
        var all = read().sessions;
        for (var i = 0; i < all.length; i++) {
            if (all[i].id === id) {
                return all[i];
            }
        }
        return null;
    }

    function update(id, patch) {
        var db = read(),
            target = null;
        db.sessions.forEach(function (s) {
            if (s.id === id) {
                target = s;
            }
        });
        if (!target) {
            return { ok: false, error: "That session no longer exists." };
        }

        if (patch && typeof patch.title === "string") {
            var title = cleanText(patch.title, 120);
            if (!title) {
                return { ok: false, error: "A name cannot be empty." };
            }
            if (title !== target.title) {
                target.title = title;
                target.updated = Date.now();
            }
        }
        if (patch && typeof patch.starred === "boolean") {
            target.starred = patch.starred;
        }

        var result = write(db);
        return result.ok ? { ok: true, session: target } : result;
    }

    function remove(id) {
        var db = read(),
            index = -1;
        db.sessions.forEach(function (s, i) {
            if (s.id === id) {
                index = i;
            }
        });
        if (index === -1) {
            return null;
        }
        var removed = db.sessions.splice(index, 1)[0];
        var result = write(db);
        return result.ok ? { session: removed, index: index } : null;
    }

    function restore(session, index) {
        var s = cleanSession(session, Date.now());
        if (!s || !s.id) {
            return { ok: false, error: "Nothing to restore." };
        }
        var db = read();
        if (
            db.sessions.some(function (x) {
                return x.id === s.id;
            })
        ) {
            return { ok: true, session: s };
        }
        var at =
            typeof index === "number"
                ? Math.min(Math.max(index, 0), db.sessions.length)
                : db.sessions.length;
        db.sessions.splice(at, 0, s);
        var result = write(db);
        return result.ok ? { ok: true, session: s } : result;
    }

    function clear() {
        return write({ sessions: [] });
    }

    function stats() {
        var all = read().sessions,
            total = 0,
            scored = 0,
            starred = 0,
            bytes = 0;
        all.forEach(function (s) {
            if (s.starred) {
                starred++;
            }
            if (s.summary) {
                total += s.summary.score;
                scored++;
            }
        });
        try {
            var raw = readRaw();
            bytes = raw ? raw.length * 2 : 0;
        } catch (e) {
            bytes = 0;
        }
        return {
            count: all.length,
            starred: starred,
            avgScore: scored ? Math.round(total / scored) : null,
            bytes: bytes,
            quotaBytes: QUOTA_BYTES,
            percent: Math.min(100, (bytes / QUOTA_BYTES) * 100),
            persistent: !useMemory,
            max: MAX_SESSIONS,
        };
    }

    /* ---------- export (Unit 5: JSON.stringify) ---------- */
    function exportAll(ids) {
        var all = read().sessions;
        if (ids) {
            all = all.filter(function (s) {
                return ids.indexOf(s.id) !== -1;
            });
        }
        return JSON.stringify(
            {
                app: "CodeLens",
                type: "sessions",
                version: VERSION,
                exportedAt: new Date().toISOString(),
                count: all.length,
                sessions: all,
            },
            null,
            2,
        );
    }

    function exportOne(id) {
        return exportAll([id]);
    }

    /* ---------- import (Unit 5: JSON.parse + validation) ---------- */
    function parseImport(text) {
        if (typeof text !== "string" || !text.trim()) {
            return { ok: false, error: "The file is empty." };
        }
        var data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            return {
                ok: false,
                error: "This is not a valid JSON file. " + e.message,
            };
        }

        var items;
        if (Array.isArray(data)) {
            items = data;
        } else if (data && Array.isArray(data.sessions)) {
            items = data.sessions;
        } else if (
            data &&
            typeof data === "object" &&
            typeof data.code === "string"
        ) {
            items = [data];
        } else {
            return {
                ok: false,
                error: "No sessions were found. Please choose a file exported from CodeLens.",
            };
        }

        if (
            data &&
            !Array.isArray(data) &&
            typeof data.app === "string" &&
            data.app !== "CodeLens"
        ) {
            return {
                ok: false,
                error:
                    'This file was made by "' +
                    cleanText(data.app, 40) +
                    '", not by CodeLens.',
            };
        }

        var now = Date.now(),
            sessions = [],
            invalid = 0;
        items.slice(0, MAX_IMPORT_ITEMS).forEach(function (item) {
            var s = cleanSession(item, now);
            if (s && s.code.trim()) {
                sessions.push(s);
            } else {
                invalid++;
            }
        });
        if (items.length > MAX_IMPORT_ITEMS) {
            invalid += items.length - MAX_IMPORT_ITEMS;
        }

        return {
            ok: true,
            sessions: sessions,
            invalid: invalid,
            total: items.length,
            exportedAt:
                data && typeof data.exportedAt === "string"
                    ? cleanText(data.exportedAt, 40)
                    : null,
        };
    }

    function indexExisting(list) {
        var ids = {},
            sigs = {};
        list.forEach(function (s) {
            ids[s.id] = true;
            sigs[signature(s)] = true;
        });
        return { ids: ids, sigs: sigs };
    }

    function countNew(sessions) {
        var seen = indexExisting(read().sessions),
            fresh = 0;
        sessions.forEach(function (s) {
            var sig = signature(s);
            if ((s.id && seen.ids[s.id]) || seen.sigs[sig]) {
                return;
            }
            seen.sigs[sig] = true;
            if (s.id) {
                seen.ids[s.id] = true;
            }
            fresh++;
        });
        return fresh;
    }

    function importSessions(sessions, mode) {
        var db = read();
        var previous = db.sessions.length;
        var out = mode === "replace" ? [] : db.sessions.slice();
        var seen = indexExisting(out),
            added = 0,
            skipped = 0;

        sessions.forEach(function (s) {
            var sig = signature(s);
            if ((s.id && seen.ids[s.id]) || seen.sigs[sig]) {
                skipped++;
                return;
            }
            var copy = JSON.parse(JSON.stringify(s));
            while (!copy.id || seen.ids[copy.id]) {
                copy.id = uid();
            }
            out.push(copy);
            seen.ids[copy.id] = true;
            seen.sigs[sig] = true;
            added++;
        });

        var dropped = trimToLimit(out);
        db.sessions = out;
        var result = write(db);
        if (!result.ok) {
            return result;
        }
        return {
            ok: true,
            added: added - dropped < 0 ? 0 : added,
            skipped: skipped,
            dropped: dropped,
            replaced: mode === "replace" ? previous : 0,
        };
    }

    function onChange(fn) {
        if (typeof fn === "function") {
            listeners.push(fn);
        }
    }

    /* another tab changed the data */
    if (typeof window !== "undefined" && window.addEventListener) {
        window.addEventListener("storage", function (e) {
            if (e.key === KEY || e.key === null) {
                emit();
            }
        });
    }

    var api = {
        version: "1.0",
        save: save,
        list: list,
        get: get,
        update: update,
        remove: remove,
        restore: restore,
        clear: clear,
        stats: stats,
        exportAll: exportAll,
        exportOne: exportOne,
        parseImport: parseImport,
        countNew: countNew,
        importSessions: importSessions,
        onChange: onChange,
        uid: uid,
        limits: { maxSessions: MAX_SESSIONS, maxCodeChars: MAX_CODE_CHARS },
        get persistent() {
            return !useMemory;
        },
        get lastError() {
            return lastError;
        },
    };

    global.CodeLensStorage = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
