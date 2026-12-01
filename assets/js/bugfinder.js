/* ==========================================================
   CodeLens — bugfinder.js
   The brain of the project. It reads the rules from rules.json
   and checks JavaScript, React (JSX), HTML and JSON code.

   Units used here:
     Unit 2  regular expressions, arrays, objects, functions, loops, try/catch
     Unit 3  (the UI will show the results with DOM methods in Step 4)
     Unit 5  rules.json, JSON.parse()

   Public API (global object BugFinder):
     BugFinder.loadRules(url)          -> Promise
     BugFinder.detectLanguage(code)    -> "js" | "jsx" | "html" | "json"
     BugFinder.analyze(code, language) -> { issues, summary, score, ... }
     BugFinder.samples                 -> ready-made buggy code to test with
   ========================================================== */
(function (global) {
    "use strict";

    var rulesData = null;
    var SEVERITY_ORDER = { error: 0, warn: 1, info: 2 };
    var SEVERITY_PENALTY = { error: 15, warn: 5, info: 1 };

    var VOID_TAGS = [
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    ];
    var OPTIONAL_END = [
        "p",
        "li",
        "dt",
        "dd",
        "tr",
        "td",
        "th",
        "thead",
        "tbody",
        "tfoot",
        "option",
        "optgroup",
        "colgroup",
        "html",
        "head",
        "body",
    ];

    /* ---------- small helpers ---------- */

    function escapeRegExp(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    /* Replace every character except line breaks with a space.
     This keeps the line numbers correct after masking. */
    function blank(text) {
        return text.replace(/[^\r\n]/g, " ");
    }

    /* offsets where each line starts, used to turn an index into line/column */
    function lineStarts(text) {
        var starts = [0];
        for (var i = 0; i < text.length; i++) {
            if (text.charAt(i) === "\n") {
                starts.push(i + 1);
            }
        }
        return starts;
    }

    function locate(index, starts) {
        var low = 0,
            high = starts.length - 1;
        while (low < high) {
            var mid = Math.ceil((low + high) / 2);
            if (starts[mid] <= index) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return { line: low + 1, col: index - starts[low] + 1 };
    }

    function countNewlines(text) {
        var n = 0;
        for (var i = 0; i < text.length; i++) {
            if (text.charAt(i) === "\n") {
                n++;
            }
        }
        return n;
    }

    /* ---------- masking: hide comments and strings so rules do not
                 fire on text that is not real code ---------- */

    /* A "/" starts a regex literal when the previous real character
     is an operator or an opening bracket, not a name or a number. */
    function startsRegex(out) {
        var k = out.length - 1;
        while (k >= 0 && /\s/.test(out.charAt(k))) {
            k--;
        }
        var prev = k >= 0 ? out.charAt(k) : "";
        return prev === "" || "(,=:[!&|?{};+*%~^".indexOf(prev) !== -1;
    }

    /* index of the closing "/" of a regex literal that starts at i, or -1 */
    function regexEnd(code, i) {
        var inClass = false;
        for (var j = i + 1; j < code.length; j++) {
            var c = code.charAt(j);
            if (c === "\n") {
                return -1;
            }
            if (c === "\\") {
                j++;
                continue;
            }
            if (c === "[") {
                inClass = true;
            } else if (c === "]") {
                inClass = false;
            } else if (c === "/" && !inClass) {
                return j > i + 1 ? j : -1;
            }
        }
        return -1;
    }

    function maskJs(code) {
        var out = "",
            i = 0,
            n = code.length,
            state = "code",
            quote = "";
        while (i < n) {
            var ch = code.charAt(i),
                next = code.charAt(i + 1);

            if (state === "code") {
                if (ch === "/" && next === "/") {
                    state = "line";
                    out += "  ";
                    i += 2;
                    continue;
                }
                if (ch === "/" && next === "*") {
                    state = "block";
                    out += "  ";
                    i += 2;
                    continue;
                }
                if (ch === "/" && startsRegex(out)) {
                    var end = regexEnd(code, i);
                    if (end > 0) {
                        out += "/" + blank(code.slice(i + 1, end)) + "/";
                        i = end + 1;
                        continue;
                    }
                }
                if (ch === "'" && /[A-Za-z0-9]/.test(code.charAt(i - 1))) {
                    out += ch;
                    i++;
                    continue;
                } /* apostrophe in JSX text, e.g. Don't */
                if (ch === '"' || ch === "'" || ch === "`") {
                    state = "str";
                    quote = ch;
                    out += ch;
                    i++;
                    continue;
                }
                out += ch;
                i++;
            } else if (state === "line") {
                if (ch === "\n") {
                    state = "code";
                    out += ch;
                } else {
                    out += " ";
                }
                i++;
            } else if (state === "block") {
                if (ch === "*" && next === "/") {
                    state = "code";
                    out += "  ";
                    i += 2;
                    continue;
                }
                out += ch === "\n" ? ch : " ";
                i++;
            } else {
                /* inside a string */
                if (ch === "\\") {
                    out += " ";
                    if (i + 1 < n) {
                        out += next === "\n" ? "\n" : " ";
                    }
                    i += 2;
                    continue;
                }
                if (ch === quote) {
                    state = "code";
                    out += ch;
                    i++;
                    continue;
                }
                if (ch === "\n" && quote !== "`") {
                    state = "code";
                    out += ch;
                    i++;
                    continue;
                }
                out += ch === "\n" ? ch : " ";
                i++;
            }
        }
        return out;
    }

    function maskJson(code) {
        var out = "",
            inStr = false;
        for (var i = 0; i < code.length; i++) {
            var ch = code.charAt(i);
            if (!inStr) {
                out += ch;
                if (ch === '"') {
                    inStr = true;
                }
            } else if (ch === "\\") {
                out += " ";
                if (i + 1 < code.length) {
                    out += code.charAt(i + 1) === "\n" ? "\n" : " ";
                    i++;
                }
            } else if (ch === '"') {
                inStr = false;
                out += ch;
            } else if (ch === "\n") {
                inStr = false;
                out += ch;
            } else {
                out += " ";
            }
        }
        return out;
    }

    function maskHtml(code) {
        return code
            .replace(/<!--[\s\S]*?-->/g, blank)
            .replace(
                /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
                function (all, a, b, c) {
                    return a + blank(b) + c;
                },
            )
            .replace(
                /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
                function (all, a, b, c) {
                    return a + blank(b) + c;
                },
            );
    }

    /* ---------- language detection ---------- */

    var JSX_HINT =
        /\bclassName\s*=|\bimport\s+React\b|from\s+["']react["']|\buseState\s*\(|\buseEffect\s*\(|\breturn\s*\(?\s*<[A-Za-z]|<>|<\/>|=>\s*\(?\s*<[A-Za-z]|\bReact\.|<[A-Z][A-Za-z0-9.]*[\s\/>]/;

    function detectLanguage(code) {
        var t = String(code || "").trim();
        if (!t) {
            return "js";
        }

        if (/^[\[{]/.test(t)) {
            try {
                JSON.parse(t);
                return "json";
            } catch (e) {
                /* maybe broken JSON, check below */
            }
            var looksLikeCode =
                /\b(?:function|const|let|var|return|class|import|export)\b|=>|;/.test(
                    t,
                );
            if (!looksLikeCode && /^[\[{]\s*["'\w$}\]\d-]/.test(t)) {
                return "json";
            }
        }

        if (/^\s*<!doctype\s+html|<html[\s>]/i.test(t)) {
            return "html";
        }
        if (JSX_HINT.test(t)) {
            return "jsx";
        }
        if (/^</.test(t)) {
            return "html";
        }
        return "js";
    }

    /* ---------- custom checks ----------
     Each check receives a context object and returns a list of hits.
     A hit is { index } or { line, col }, plus an optional message. */

    var CHECKS = {};

    CHECKS.brackets = function (ctx) {
        var closeOf = { "(": ")", "[": "]", "{": "}" };
        var openOf = { ")": "(", "]": "[", "}": "{" };
        var text = ctx.masked,
            stack = [],
            hits = [];

        for (var i = 0; i < text.length && hits.length < 6; i++) {
            var ch = text.charAt(i);
            if (closeOf[ch]) {
                stack.push({ ch: ch, index: i });
            } else if (openOf[ch]) {
                if (stack.length === 0) {
                    hits.push({
                        index: i,
                        message:
                            "Unexpected '" +
                            ch +
                            "' has no matching '" +
                            openOf[ch] +
                            "'.",
                    });
                } else {
                    var top = stack[stack.length - 1];
                    if (top.ch === openOf[ch]) {
                        stack.pop();
                    } else {
                        var where = locate(top.index, ctx.starts).line;
                        hits.push({
                            index: i,
                            message:
                                "Found '" +
                                ch +
                                "' but '" +
                                top.ch +
                                "' from line " +
                                where +
                                " is still open.",
                        });
                        stack.pop();
                    }
                }
            }
        }
        stack.forEach(function (open) {
            if (hits.length < 6) {
                hits.push({
                    index: open.index,
                    message:
                        "'" +
                        open.ch +
                        "' opened here is never closed (expected '" +
                        closeOf[open.ch] +
                        "').",
                });
            }
        });
        return hits;
    };

    /* Compiles the code with new Function(). Compiling does NOT run it. */
    CHECKS.syntax = function (ctx) {
        if (/^\s*(?:import|export)\b/m.test(ctx.masked)) {
            return [];
        }
        if (CHECKS.brackets(ctx).length > 0) {
            return [];
        }
        try {
            new Function(ctx.code);
        } catch (e) {
            return [
                { line: null, col: null, message: e.name + ": " + e.message },
            ];
        }
        return [];
    };

    CHECKS.unused = function (ctx) {
        if (ctx.skipUnused) {
            return [];
        }

        /* count how often every name appears, in one pass */
        var counts = {},
            word = /(?<![\w$.])[A-Za-z_$][\w$]*/g,
            w;
        while ((w = word.exec(ctx.code)) !== null) {
            counts[w[0]] = (counts[w[0]] || 0) + 1;
        }

        var hits = [],
            re = /\b(?:let|const|var)\s+([A-Za-z_$][\w$]*)/g,
            m;
        while ((m = re.exec(ctx.masked)) !== null) {
            if (
                /export\s*$/.test(
                    ctx.masked.slice(Math.max(0, m.index - 8), m.index),
                )
            ) {
                continue;
            }
            var name = m[1];
            if ((counts[name] || 0) <= 1) {
                hits.push({
                    index: m.index + m[0].length - name.length,
                    message:
                        "'" +
                        name +
                        "' is declared but never used in this code.",
                });
            }
        }
        return hits;
    };

    CHECKS.semicolons = function (ctx) {
        var hits = [],
            stack = [];
        var declares = /^(?:let|const|var|return|throw|break|continue)\b/;
        var calls =
            /^(?!(?:if|for|while|switch|function|catch|else|do|try|class|import|export|async|await|new|case|default)\b)[A-Za-z_$][\w$.]*\s*\(/;
        var continues = /^[.?:+\-*\/%&|,]/;

        for (var n = 0; n < ctx.maskedLines.length; n++) {
            var line = ctx.maskedLines[n];
            var trimmed = line.trim();
            var inside = stack.length ? stack[stack.length - 1] : "";

            var isStatement =
                declares.test(trimmed) ||
                (calls.test(trimmed) && /\)$/.test(trimmed));
            if (
                trimmed &&
                inside !== "(" &&
                inside !== "[" &&
                isStatement &&
                !/[;{,(\[+\-*\/%&|?:=<>.!^~]$/.test(trimmed) &&
                !/=>$/.test(trimmed)
            ) {
                var open =
                    (trimmed.match(/\(/g) || []).length -
                    (trimmed.match(/\)/g) || []).length;
                var braces =
                    (trimmed.match(/\{/g) || []).length -
                    (trimmed.match(/\}/g) || []).length;
                var squares =
                    (trimmed.match(/\[/g) || []).length -
                    (trimmed.match(/\]/g) || []).length;
                var ticks = (trimmed.match(/`/g) || []).length;
                var nextLine = "";
                for (var k = n + 1; k < ctx.maskedLines.length; k++) {
                    if (ctx.maskedLines[k].trim()) {
                        nextLine = ctx.maskedLines[k].trim();
                        break;
                    }
                }
                var isBareKeyword = /^(?:return|break|continue)$/.test(trimmed);
                if (
                    open === 0 &&
                    braces === 0 &&
                    squares === 0 &&
                    ticks % 2 === 0 &&
                    !isBareKeyword &&
                    !continues.test(nextLine)
                ) {
                    hits.push({ line: n + 1, col: line.length + 1 });
                }
            }

            for (var c = 0; c < line.length; c++) {
                var ch = line.charAt(c);
                if (ch === "(" || ch === "[" || ch === "{") {
                    stack.push(ch);
                } else if (
                    (ch === ")" || ch === "]" || ch === "}") &&
                    stack.length
                ) {
                    stack.pop();
                }
            }
        }
        return hits;
    };

    CHECKS.jsonParseNoTry = function (ctx) {
        var text = ctx.masked,
            hits = [],
            stack = [],
            at = {},
            m;
        var re = /JSON\s*\.\s*parse\s*\(/g;
        while ((m = re.exec(text)) !== null) {
            at[m.index] = true;
        }

        for (var i = 0; i < text.length; i++) {
            var ch = text.charAt(i);
            if (ch === "{") {
                stack.push(
                    /\btry\s*$/.test(text.slice(Math.max(0, i - 12), i)),
                );
            } else if (ch === "}") {
                stack.pop();
            } else if (at[i] && stack.indexOf(true) === -1) {
                hits.push({ index: i });
            }
        }
        return hits;
    };

    CHECKS.mapKeys = function (ctx) {
        var text = ctx.masked,
            hits = [],
            re = /\.map\s*\(/g,
            m;
        while ((m = re.exec(text)) !== null) {
            var start = m.index + m[0].length,
                depth = 1,
                i = start;
            while (i < text.length && depth > 0) {
                if (text.charAt(i) === "(") {
                    depth++;
                } else if (text.charAt(i) === ")") {
                    depth--;
                }
                i++;
            }
            var body = text.slice(start, i);
            if (/<[A-Za-z]/.test(body) && !/\bkey\s*=/.test(body)) {
                hits.push({ index: m.index });
            }
        }
        return hits;
    };

    CHECKS.tags = function (ctx) {
        var re = /<(\/?)([A-Za-z][\w:-]*)\b[^>]*?(\/?)>/g,
            m,
            stack = [],
            hits = [];
        while ((m = re.exec(ctx.masked)) !== null && hits.length < 8) {
            var closing = m[1] === "/",
                name = m[2].toLowerCase(),
                selfClosed = m[3] === "/";
            if (!closing) {
                if (VOID_TAGS.indexOf(name) === -1 && !selfClosed) {
                    stack.push({ name: name, index: m.index });
                }
                continue;
            }
            if (VOID_TAGS.indexOf(name) !== -1) {
                continue;
            }

            var found = -1;
            for (var s = stack.length - 1; s >= 0; s--) {
                if (stack[s].name === name) {
                    found = s;
                    break;
                }
            }
            if (found === -1) {
                hits.push({
                    index: m.index,
                    message:
                        "Closing </" + name + "> has no matching opening tag.",
                });
            } else {
                for (var u = stack.length - 1; u > found; u--) {
                    if (OPTIONAL_END.indexOf(stack[u].name) === -1) {
                        hits.push({
                            index: stack[u].index,
                            message:
                                "<" +
                                stack[u].name +
                                "> opened here is never closed (missing </" +
                                stack[u].name +
                                ">).",
                        });
                    }
                }
                stack.length = found;
            }
        }
        stack.forEach(function (open) {
            if (OPTIONAL_END.indexOf(open.name) === -1 && hits.length < 8) {
                hits.push({
                    index: open.index,
                    message:
                        "<" +
                        open.name +
                        "> opened here is never closed (missing </" +
                        open.name +
                        ">).",
                });
            }
        });
        return hits;
    };

    CHECKS.duplicateIds = function (ctx) {
        var re = /\sid\s*=\s*["']([^"']+)["']/gi,
            m,
            seen = {},
            hits = [];
        while ((m = re.exec(ctx.masked)) !== null) {
            var id = m[1];
            if (seen[id] !== undefined) {
                var first = locate(seen[id], ctx.starts).line;
                hits.push({
                    index: m.index + 1,
                    message:
                        'id="' +
                        id +
                        '" is already used on line ' +
                        first +
                        ".",
                });
            } else {
                seen[id] = m.index;
            }
        }
        return hits;
    };

    function repeatedTag(ctx, tagName, text) {
        var re = new RegExp("<" + tagName + "\\b", "gi"),
            m,
            hits = [],
            count = 0;
        while ((m = re.exec(ctx.masked)) !== null) {
            count++;
            if (count > 1) {
                hits.push({ index: m.index, message: text });
            }
        }
        return hits;
    }
    CHECKS.multipleMain = function (ctx) {
        return repeatedTag(
            ctx,
            "main",
            "This is <main> number 2 or more. Only one <main> is allowed per page.",
        );
    };
    CHECKS.multipleH1 = function (ctx) {
        return repeatedTag(
            ctx,
            "h1",
            "This is <h1> number 2 or more. Prefer a single <h1> per page.",
        );
    };

    CHECKS.divSoup = function (ctx) {
        var divs = ctx.masked.match(/<div\b/gi) || [];
        if (
            divs.length >= 6 &&
            !/<(?:header|nav|main|section|article|aside|footer)\b/i.test(
                ctx.masked,
            )
        ) {
            return [
                {
                    index: ctx.masked.search(/<div\b/i),
                    message:
                        "Found " +
                        divs.length +
                        " <div> tags and no semantic tags such as <header>, <main> or <footer>.",
                },
            ];
        }
        return [];
    };

    CHECKS.inputLabels = function (ctx) {
        var re = /<(input|textarea|select)\b[^>]*>/gi,
            m,
            hits = [];
        var lower = ctx.masked.toLowerCase();
        while ((m = re.exec(ctx.masked)) !== null) {
            var tag = m[0],
                kind = m[1].toLowerCase();
            if (kind === "input") {
                var typeMatch = /\btype\s*=\s*["']?(\w+)/i.exec(tag);
                var type = typeMatch ? typeMatch[1].toLowerCase() : "text";
                if (
                    ["hidden", "submit", "button", "reset", "image"].indexOf(
                        type,
                    ) !== -1
                ) {
                    continue;
                }
            }
            if (/\baria-label(?:ledby)?\s*=/i.test(tag)) {
                continue;
            }

            var idMatch = /\bid\s*=\s*["']([^"']+)["']/i.exec(tag);
            if (idMatch) {
                var labelFor = new RegExp(
                    "<label\\b[^>]*\\bfor\\s*=\\s*[\"']" +
                        escapeRegExp(idMatch[1]) +
                        "[\"']",
                    "i",
                );
                if (labelFor.test(ctx.masked)) {
                    continue;
                }
            }
            var lastOpen = lower.lastIndexOf("<label", m.index);
            var lastClose = lower.lastIndexOf("</label", m.index);
            if (lastOpen > lastClose) {
                continue;
            }

            hits.push({
                index: m.index,
                message:
                    "This <" +
                    kind +
                    '> has no <label>. Add <label for="id"> or an aria-label.',
            });
        }
        return hits;
    };

    CHECKS.jsonParse = function (ctx) {
        try {
            JSON.parse(ctx.code);
            return [];
        } catch (e) {
            var msg = String(e.message || e),
                line = null,
                col = null,
                m;
            if ((m = /line (\d+) column (\d+)/i.exec(msg)) !== null) {
                line = +m[1];
                col = +m[2];
            } else if ((m = /position (\d+)/i.exec(msg)) !== null) {
                var pos = locate(+m[1], ctx.starts);
                line = pos.line;
                col = pos.col;
            }
            return [{ line: line, col: col, message: msg }];
        }
    };

    /* ---------- rule runners ---------- */

    function runRegex(rule, ctx) {
        var hits = [],
            re,
            m;
        var text = rule.source === "raw" ? ctx.code : ctx.masked;
        try {
            var flags = rule.flags || "g";
            if (flags.indexOf("g") === -1) {
                flags += "g";
            }
            re = new RegExp(rule.pattern, flags);
        } catch (e) {
            return hits;
        }
        while ((m = re.exec(text)) !== null) {
            if (m[0].length === 0) {
                re.lastIndex++;
                continue;
            }
            var lead =
                m[0].length -
                m[0].replace(/^\s+/, "").length; /* skip leading spaces */
            hits.push({ index: m.index + lead });
        }
        return hits;
    }

    function runMissing(rule, ctx) {
        var whenMatch = new RegExp(rule.when, "i").exec(ctx.masked);
        if (!whenMatch) {
            return [];
        }
        if (new RegExp(rule.pattern, rule.flags || "i").test(ctx.masked)) {
            return [];
        }
        return [{ index: whenMatch.index }];
    }

    function runTypos(rule, ctx) {
        var names = Object.keys(rule.map || {});
        if (!names.length) {
            return [];
        }
        var re = new RegExp(
            "(?<![\\w$])(" + names.map(escapeRegExp).join("|") + ")(?![\\w$])",
            "g",
        );
        var hits = [],
            m;
        while ((m = re.exec(ctx.masked)) !== null) {
            hits.push({
                index: m.index,
                message:
                    "'" +
                    m[1] +
                    "' is probably a typo. Did you mean '" +
                    rule.map[m[1]] +
                    "'?",
            });
        }
        return hits;
    }

    function runRule(rule, ctx) {
        try {
            if (rule.type === "regex") {
                return runRegex(rule, ctx);
            }
            if (rule.type === "missing") {
                return runMissing(rule, ctx);
            }
            if (rule.type === "typos") {
                return runTypos(rule, ctx);
            }
            if (rule.type === "check" && CHECKS[rule.check]) {
                return CHECKS[rule.check](ctx);
            }
        } catch (e) {
            /* a faulty rule must never crash the whole scan */
        }
        return [];
    }

    function toIssue(rule, hit, ctx) {
        var line = hit.line,
            col = hit.col;
        if (hit.index !== undefined) {
            var pos = locate(hit.index, ctx.starts);
            line = pos.line;
            col = pos.col;
        }
        var source = line ? ctx.lines[line - 1] || "" : "";
        return {
            ruleId: rule.id,
            severity: rule.severity,
            unit: rule.unit,
            title: rule.title,
            line: line || null,
            col: col || null,
            message: hit.message || rule.message,
            why: rule.why || "",
            fix: rule.fix || "",
            code: source.trim().slice(0, 160),
        };
    }

    /* ---------- the scan ---------- */

    function scan(code, lang, options) {
        var masked =
            lang === "json"
                ? maskJson(code)
                : lang === "html"
                  ? maskHtml(code)
                  : maskJs(code);
        var ctx = {
            code: code,
            masked: masked,
            lines: code.split("\n"),
            maskedLines: masked.split("\n"),
            starts: lineStarts(code),
            language: lang,
            skipUnused: !!(options && options.skipUnused),
        };
        var issues = [];

        rulesData.rules.forEach(function (rule) {
            if (rule.languages.indexOf(lang) === -1) {
                return;
            }
            if (
                rule.fallback &&
                issues.some(function (i) {
                    return i.severity === "error";
                })
            ) {
                return;
            }
            runRule(rule, ctx).forEach(function (hit) {
                issues.push(toIssue(rule, hit, ctx));
            });
        });
        return issues;
    }

    /* JavaScript written inside <script> tags of an HTML page is checked too */
    function scanEmbeddedScripts(code) {
        var re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
            m,
            found = [];
        while ((m = re.exec(code)) !== null) {
            var attrs = m[1],
                body = m[2];
            if (/\bsrc\s*=/i.test(attrs)) {
                continue;
            }
            if (
                /type\s*=\s*["']?(?:module|application\/(?:ld\+)?json|text\/template)/i.test(
                    attrs,
                )
            ) {
                continue;
            }
            if (!body.trim()) {
                continue;
            }

            var bodyStart = m.index + m[0].indexOf(">") + 1;
            var offset = countNewlines(code.slice(0, bodyStart));
            scan(body, "js", { skipUnused: true }).forEach(function (issue) {
                if (issue.line) {
                    issue.line += offset;
                }
                found.push(issue);
            });
        }
        return found;
    }

    function analyze(code, language) {
        if (!rulesData) {
            throw new Error(
                "Rules are not loaded yet. Call BugFinder.loadRules() first.",
            );
        }
        var started = Date.now();
        code = String(code === undefined || code === null ? "" : code).replace(
            /\r\n?/g,
            "\n",
        );
        var lang =
            !language || language === "auto" ? detectLanguage(code) : language;

        var issues = [];
        if (code.trim()) {
            issues = scan(code, lang, null);
            if (lang === "html") {
                issues = issues.concat(scanEmbeddedScripts(code));
            }
        }

        /* remove duplicates, then sort by line, column and severity */
        var seen = {};
        issues = issues.filter(function (i) {
            var key = i.ruleId + "|" + i.line + "|" + i.col + "|" + i.message;
            if (seen[key]) {
                return false;
            }
            seen[key] = true;
            return true;
        });
        issues.sort(function (a, b) {
            var la = a.line === null ? Infinity : a.line,
                lb = b.line === null ? Infinity : b.line;
            return (
                la - lb ||
                (a.col || 0) - (b.col || 0) ||
                SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
            );
        });

        var summary = { error: 0, warn: 0, info: 0, total: issues.length };
        var penalty = 0;
        issues.forEach(function (i) {
            summary[i.severity]++;
            penalty += SEVERITY_PENALTY[i.severity];
        });

        return {
            language: lang,
            lines: code ? code.split("\n").length : 0,
            empty: !code.trim(),
            issues: issues,
            summary: summary,
            score: Math.max(0, 100 - penalty),
            elapsedMs: Date.now() - started,
        };
    }

    /* ---------- loading rules (Unit 5: JSON) ---------- */

    function setRules(data) {
        if (!data || !Array.isArray(data.rules)) {
            throw new Error("rules.json has no 'rules' array.");
        }
        rulesData = data;
        return data;
    }

    function loadRules(url) {
        return fetch(url || "/assets/data/rules.json")
            .then(function (response) {
                if (!response.ok) {
                    throw new Error(
                        "Could not load rules (HTTP " + response.status + ").",
                    );
                }
                return response.json();
            })
            .then(setRules);
    }

    /* ---------- ready-made samples for testing in the console ---------- */

    var samples = {
        js: [
            "// score checker",
            "var score = 5;",
            "let spare = 10;",
            "if (score == 5) {",
            '  console.log("five")',
            "}",
            'if (score = 3) { alert("hi"); }',
            'document.getElementByID("box").innerHtml = "Hello";',
            'const data = JSON.parse(localStorage.getItem("x"));',
        ].join("\n"),

        jsx: [
            'import React from "react";',
            "",
            "export default function List({ items }) {",
            "  return (",
            '    <div class="list" style="color: red">',
            '      <img src="logo.png">',
            "      <button onclick={save}>Save</button>",
            "      {items.map(item => <li>{item.name}</li>)}",
            "    </div>",
            "  );",
            "}",
        ].join("\n"),

        html: [
            "<html>",
            "<head>",
            '  <meta charset="UTF-8">',
            "</head>",
            "<body>",
            "  <center>Welcome</center>",
            '  <img src="cat.png">',
            '  <div id="box"><span>Hello</div>',
            '  <div id="box"></div>',
            "  <form>",
            '    <input type="text" name="user">',
            "  </form>",
            "  <script>",
            "    var total = 10",
            "    if (total == 10) { console.log(total) }",
            "  </script>",
            "</body>",
            "</html>",
        ].join("\n"),

        json: [
            "{",
            "  name: 'Asha',",
            '  "age": 21,',
            '  "city": "Pune"',
            '  "skills": ["HTML", "CSS",],',
            '  "score": 007',
            "}",
        ].join("\n"),

        clean: [
            "const total = [1, 2, 3].reduce((sum, n) => sum + n, 0);",
            "if (total === 6) {",
            '  document.title = "Six";',
            "}",
        ].join("\n"),
    };

    /* ---------- public API ---------- */

    /* console helper: BugFinder.print(code) shows a neat table */
    function print(code, language) {
        var result = analyze(code, language);
        console.log(
            "Language: " +
                result.language +
                " | Score: " +
                result.score +
                "/100 | " +
                result.summary.error +
                " errors, " +
                result.summary.warn +
                " warnings, " +
                result.summary.info +
                " tips | " +
                result.elapsedMs +
                " ms",
        );
        if (result.issues.length) {
            console.table(
                result.issues.map(function (i) {
                    return {
                        line: i.line,
                        type: i.severity,
                        rule: i.ruleId,
                        message: i.message,
                    };
                }),
            );
        } else {
            console.log("All clear. No problems found.");
        }
    }

    var api = {
        version: "1.0",
        print: print,
        loadRules: loadRules,
        setRules: setRules,
        getRules: function () {
            return rulesData ? rulesData.rules : [];
        },
        detectLanguage: detectLanguage,
        analyze: analyze,
        samples: samples,
    };

    global.BugFinder = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
