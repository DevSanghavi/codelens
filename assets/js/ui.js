/* ==========================================================
   CodeLens — ui.js
   The interface layer. It connects the page (HTML) to the
   Bug Finder engine (bugfinder.js).

   Units used here:
     Unit 3  DOM: getElementById, createElement, appendChild, textContent,
             setAttribute, dataset, classList, addEventListener, the event
             object, event bubbling (delegation), FileReader, form validation
     Unit 4  jQuery: selectors, .on(), .each(), .text(), .addClass(),
             .attr(), effects (.fadeIn .fadeOut .slideDown .slideUp .toggle),
             .animate(), chaining
     Unit 5  JSON.stringify() / JSON.parse() for the saved draft
   ========================================================== */
(function ($) {
    "use strict";

    var LINE_HEIGHT = 24; /* must match the CSS */
    var RING_LENGTH = 2 * Math.PI * 34; /* circumference of the score ring */
    var MAX_ISSUES_SHOWN = 200;
    var MAX_FILE_KB = 300;
    /* true when the page sits inside the Help page demo (?embed=1) */
    const EMBEDDED =
        new URLSearchParams(window.location.search).get("embed") === "1";

    var LANG_NAMES = {
        auto: "Auto-detect",
        js: "JavaScript",
        jsx: "React JSX",
        html: "HTML",
        json: "JSON",
    };
    var EXT_TO_LANG = {
        js: "js",
        jsx: "jsx",
        html: "html",
        htm: "html",
        json: "json",
        txt: "auto",
    };
    var SEV_LABEL = { error: "error", warn: "warning", info: "tip" };
    var SEV_RANK = { error: 0, warn: 1, info: 2 };

    /* ---------- tiny DOM helper (Unit 3) ---------- */
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined) {
            node.textContent = text;
        }
        return node;
    }

    function countLines(text) {
        var n = 1;
        for (var i = 0; i < text.length; i++) {
            if (text.charAt(i) === "\n") {
                n++;
            }
        }
        return n;
    }

    /* ---------- toast messages (jQuery effects) ----------
     toast("Saved.")                                  a simple message
     toast("Deleted.", "warn", { label: "Undo", onClick: fn })   with a button */
    function toast(message, type, action) {
        var $zone = $("#toastZone");
        if (!$zone.length) {
            return;
        }
        var $note = $("<div>", {
            class: "cl-toast cl-toast-" + (type || "ok"),
            role: "status",
        });
        $("<span>", { class: "cl-toast-text", text: message }).appendTo($note);
        if (action && action.label) {
            $("<button>", {
                type: "button",
                class: "cl-toast-action",
                text: action.label,
            })
                .on("click", function () {
                    $note.stop(true, true).remove();
                    if (action.onClick) {
                        action.onClick();
                    }
                })
                .appendTo($note);
        }
        $note.hide().appendTo($zone).fadeIn(180);
        setTimeout(
            function () {
                $note.fadeOut(300, function () {
                    $note.remove();
                });
            },
            action ? 7000 : 2800,
        );
    }

    /* ---------- download a piece of text as a file (Blob) ---------- */
    function downloadText(text, filename) {
        var blob = new Blob([text], { type: "application/json;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(function () {
            URL.revokeObjectURL(url);
        }, 1000);
    }

    /* "5 min ago", "yesterday", or the date */
    function timeAgo(ms) {
        var seconds = Math.round((Date.now() - ms) / 1000);
        if (seconds < 45) {
            return "just now";
        }
        var minutes = Math.round(seconds / 60);
        if (minutes < 60) {
            return minutes + " min ago";
        }
        var hours = Math.round(minutes / 60);
        if (hours < 24) {
            return hours + (hours === 1 ? " hour" : " hours") + " ago";
        }
        var days = Math.round(hours / 24);
        if (days === 1) {
            return "yesterday";
        }
        if (days < 7) {
            return days + " days ago";
        }
        return new Date(ms).toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
        });
    }

    /* a small pop-up window. Returns a Promise with the value of the button pressed (null = cancelled) */
    function showDialog(options) {
        return new Promise(function (resolve) {
            var previous = document.activeElement;
            var backdrop = el("div", "cl-dialog-backdrop");
            var box = el("div", "cl-dialog glass");
            box.setAttribute("role", "dialog");
            box.setAttribute("aria-modal", "true");
            box.setAttribute("aria-labelledby", "dialogTitle");

            var title = el("h2", "cl-dialog-title", options.title);
            title.id = "dialogTitle";
            var body = el("div", "cl-dialog-body");
            if (typeof options.body === "string") {
                body.textContent = options.body;
            } else {
                body.appendChild(options.body);
            }
            var actions = el("div", "cl-dialog-actions");

            options.buttons.forEach(function (b) {
                var kind =
                    b.kind === "primary"
                        ? "btn-lens"
                        : b.kind === "danger"
                          ? "btn-danger-soft"
                          : "btn-ghost";
                var button = el("button", "btn btn-sm " + kind, b.label);
                button.type = "button";
                button.disabled = Boolean(b.disabled);
                button.addEventListener("click", function () {
                    close(b.value);
                });
                actions.appendChild(button);
            });

            box.appendChild(title);
            box.appendChild(body);
            box.appendChild(actions);
            backdrop.appendChild(box);
            document.body.appendChild(backdrop);
            $(backdrop).hide().fadeIn(150);

            var buttons = [].slice.call(
                actions.querySelectorAll("button:not([disabled])"),
            );
            var primary =
                actions.querySelector(".btn-lens:not([disabled])") ||
                buttons[buttons.length - 1];
            if (primary) {
                primary.focus();
            }

            function onKey(e) {
                if (e.key === "Escape") {
                    e.preventDefault();
                    close(null);
                    return;
                }
                if (e.key === "Tab" && buttons.length) {
                    /* keep the focus inside the pop-up */
                    var first = buttons[0],
                        last = buttons[buttons.length - 1];
                    if (e.shiftKey && document.activeElement === first) {
                        e.preventDefault();
                        last.focus();
                    } else if (!e.shiftKey && document.activeElement === last) {
                        e.preventDefault();
                        first.focus();
                    }
                }
            }
            backdrop.addEventListener("click", function (e) {
                if (e.target === backdrop) {
                    close(null);
                }
            });
            document.addEventListener("keydown", onKey);

            function close(value) {
                document.removeEventListener("keydown", onKey);
                $(backdrop)
                    .stop(true, true)
                    .fadeOut(120, function () {
                        backdrop.remove();
                        if (previous && previous.focus) {
                            previous.focus();
                        }
                        resolve(value);
                    });
            }
        });
    }

    /* ==========================================================
     SHARED: theme toggle (every page)
     ========================================================== */
    function initTheme() {
        $("#themeToggle").on("click", function () {
            var $html = $("html");
            var next =
                $html.attr("data-bs-theme") === "dark" ? "light" : "dark";
            $html.attr("data-bs-theme", next);
            try {
                localStorage.setItem("codelens-theme", next);
            } catch (e) {
                /* storage blocked */
            }
        });
    }

    /* ==========================================================
     HOME PAGE: typing effect on the headline
     ========================================================== */
    function initTyping() {
        var target = document.getElementById("typed");
        if (!target) {
            return;
        }
        if (
            window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            return;
        }

        var words = ["bug", "typo", "mistake", "error"];
        var w = 0,
            c = 0,
            deleting = false;

        function tick() {
            var word = words[w];
            c += deleting ? -1 : 1;
            target.textContent = word.substring(0, c);

            var delay = deleting ? 60 : 110;
            if (!deleting && c === word.length) {
                deleting = true;
                delay = 1400;
            } else if (deleting && c === 0) {
                deleting = false;
                w = (w + 1) % words.length;
                delay = 300;
            }
            setTimeout(tick, delay);
        }
        tick();
    }

    /* ==========================================================
     EDITOR PAGE
     ========================================================== */
    function initEditor() {
        /* ----- grab elements ----- */
        var form = document.getElementById("checkForm");
        var ta = document.getElementById("codeInput");
        var paper = document.getElementById("codePaper");
        var gutterInner = document.getElementById("gutterInner");
        var gutterNums = document.getElementById("gutterNums");
        var gutterMarks = document.getElementById("gutterMarks");
        var backdropInner = document.getElementById("backdropInner");
        var lineMarks = document.getElementById("lineMarks");
        var curLine = document.getElementById("curLine");
        var langSelect = document.getElementById("langSelect");
        var sampleSelect = document.getElementById("sampleSelect");
        var fileInput = document.getElementById("fileInput");
        var copyBtn = document.getElementById("copyBtn");
        var clearBtn = document.getElementById("clearBtn");
        var autoCheck = document.getElementById("autoCheck");
        var checkBtn = document.getElementById("checkBtn");
        var codeError = document.getElementById("codeError");
        var statusPos = document.getElementById("statusPos");
        var statusStats = document.getElementById("statusStats");
        var statusLang = document.getElementById("statusLang");
        var issueList = document.getElementById("issueList");
        var ruleList = document.getElementById("ruleList");
        var ruleSearch = document.getElementById("ruleSearch");
        var ruleLang = document.getElementById("ruleLang");
        var scoreNum = document.getElementById("scoreNum");
        var ringFg = document.getElementById("ringFg");

        var state = {
            ready: false,
            hasResult: false,
            lastLines: 0,
            tabTrap: true,
            checkTimer: null,
            saveTimer: null,
            scoreProxy: null,
            filters: { error: true, warn: true, info: true },
        };

        ringFg.style.strokeDasharray = String(RING_LENGTH);
        ringFg.style.strokeDashoffset = String(RING_LENGTH);

        /* respect "reduce motion": switch jQuery animations off */
        if (
            window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            $.fx.off = true;
        }

        /* ----- gutter, scrolling, status bar ----- */
        function refreshGutter() {
            var lines = countLines(ta.value);
            if (lines !== state.lastLines) {
                var numbers = new Array(lines);
                for (var i = 0; i < lines; i++) {
                    numbers[i] = i + 1;
                }
                gutterNums.textContent = numbers.join("\n");
                state.lastLines = lines;
            }
            backdropInner.style.height =
                Math.max(lines * LINE_HEIGHT, ta.clientHeight) + "px";
        }

        function syncScroll() {
            var shift = "translateY(" + -ta.scrollTop + "px)";
            gutterInner.style.transform = shift;
            backdropInner.style.transform = shift;
        }

        function updateCursor() {
            var before = ta.value.slice(0, ta.selectionStart);
            var line = countLines(before);
            var col = ta.selectionStart - (before.lastIndexOf("\n") + 1) + 1;
            statusPos.textContent = "Ln " + line + ", Col " + col;
            curLine.style.top = (line - 1) * LINE_HEIGHT + "px";
        }

        function updateStats() {
            var lines = countLines(ta.value);
            statusStats.textContent =
                lines +
                (lines === 1 ? " line" : " lines") +
                " · " +
                ta.value.length +
                " characters";
        }

        function updateLangStatus(detected) {
            var chosen = langSelect.value;
            if (chosen === "auto") {
                statusLang.textContent =
                    "Language: auto" +
                    (detected ? " → " + LANG_NAMES[detected] : "");
            } else {
                statusLang.textContent = "Language: " + LANG_NAMES[chosen];
            }
        }

        /* ----- error message under the editor (form validation) ----- */
        function showCodeError(message) {
            ta.setAttribute("aria-invalid", "true");
            paper.classList.add("is-invalid", "shake");
            setTimeout(function () {
                paper.classList.remove("shake");
            }, 450);
            $(codeError).text(message).stop(true, true).fadeIn(150);
        }

        function clearCodeError() {
            ta.removeAttribute("aria-invalid");
            paper.classList.remove("is-invalid");
            $(codeError).stop(true, true).fadeOut(120);
        }

        /* ----- results: building the DOM ----- */
        function buildIssueItem(issue) {
            var li = el("li", "issue issue-" + issue.severity);
            li.dataset.severity = issue.severity;
            li.dataset.line = issue.line || "";

            var top = el("div", "issue-top");
            var head = el("button", "issue-head");
            head.type = "button";
            head.setAttribute("aria-expanded", "false");
            head.dataset.action = "toggle";

            var meta = el("span", "issue-meta");
            meta.appendChild(
                el(
                    "span",
                    "sev sev-" + issue.severity,
                    SEV_LABEL[issue.severity],
                ),
            );
            meta.appendChild(
                el(
                    "span",
                    "issue-loc",
                    issue.line
                        ? "Line " +
                              issue.line +
                              (issue.col ? ":" + issue.col : "")
                        : "Line unknown",
                ),
            );
            head.appendChild(meta);
            head.appendChild(el("strong", "issue-title", issue.title));
            head.appendChild(el("span", "issue-msg", issue.message));
            top.appendChild(head);

            if (issue.line) {
                var go = el("button", "issue-go", "Go to line");
                go.type = "button";
                go.dataset.action = "goto";
                go.setAttribute("aria-label", "Go to line " + issue.line);
                top.appendChild(go);
            }
            li.appendChild(top);

            var detail = el("div", "issue-detail");
            if (issue.code) {
                detail.appendChild(el("pre", "issue-code", issue.code));
            }
            if (issue.why) {
                var why = el("p", "issue-note");
                why.appendChild(el("b", null, "Why it matters: "));
                why.appendChild(document.createTextNode(issue.why));
                detail.appendChild(why);
            }
            if (issue.fix) {
                var fix = el("p", "issue-fix");
                fix.appendChild(document.createTextNode(issue.fix));
                detail.appendChild(fix);
            }
            detail.appendChild(
                el(
                    "span",
                    "issue-unit",
                    "Unit " + issue.unit + " · " + issue.ruleId,
                ),
            );
            li.appendChild(detail);
            return li;
        }

        function renderMarkers(issues) {
            var worst = {};
            issues.forEach(function (issue) {
                if (!issue.line) {
                    return;
                }
                if (
                    worst[issue.line] === undefined ||
                    SEV_RANK[issue.severity] < SEV_RANK[worst[issue.line]]
                ) {
                    worst[issue.line] = issue.severity;
                }
            });
            var rows = document.createDocumentFragment();
            var dots = document.createDocumentFragment();
            Object.keys(worst).forEach(function (line) {
                var top = (line - 1) * LINE_HEIGHT + "px";
                var row = el("div", "mk mk-" + worst[line]);
                row.style.top = top;
                rows.appendChild(row);
                var dot = el("span", "gm gm-" + worst[line]);
                dot.style.top = top;
                dots.appendChild(dot);
            });
            lineMarks.textContent = "";
            gutterMarks.textContent = "";
            lineMarks.appendChild(rows);
            gutterMarks.appendChild(dots);
        }

        function clearMarkers() {
            lineMarks.textContent = "";
            gutterMarks.textContent = "";
        }

        function applyFilters() {
            $(issueList)
                .children(".issue")
                .each(function () {
                    $(this).toggle(state.filters[this.dataset.severity]);
                });
        }

        function animateScore(target) {
            var from = state.scoreProxy ? state.scoreProxy[0].n : 0;
            if (state.scoreProxy) {
                state.scoreProxy.stop(true);
            }
            state.scoreProxy = $({ n: from });
            state.scoreProxy.animate(
                { n: target },
                {
                    duration: 600,
                    step: function (now) {
                        scoreNum.textContent = Math.round(now);
                        ringFg.style.strokeDashoffset = String(
                            RING_LENGTH * (1 - now / 100),
                        );
                    },
                    complete: function () {
                        scoreNum.textContent = target;
                        ringFg.style.strokeDashoffset = String(
                            RING_LENGTH * (1 - target / 100),
                        );
                    },
                },
            );
            ringFg.setAttribute(
                "class",
                "ring-fg " +
                    (target >= 90 ? "good" : target >= 60 ? "ok" : "bad"),
            );
        }

        function resetResults() {
            state.hasResult = false;
            issueList.textContent = "";
            clearMarkers();
            $("#summary, #allClear, #staleBar").stop(true, true).hide();
            $("#emptyState").show();
            $("#tabCount").text("0");
            updateLangStatus(null);
        }

        function renderResult(result) {
            state.hasResult = true;
            $("#staleBar").stop(true, true).slideUp(120);
            $(issueList).removeClass("is-stale");
            $("#emptyState").hide();
            $("#summary").stop(true, true).fadeIn(160);

            animateScore(result.score);
            $("#cntError").text(result.summary.error);
            $("#cntWarn").text(result.summary.warn);
            $("#cntInfo").text(result.summary.info);
            $("#tabCount").text(result.summary.total);
            $("#langBadge").text(LANG_NAMES[result.language]);
            $("#metaLine").text(
                result.lines +
                    (result.lines === 1 ? " line" : " lines") +
                    " · checked in " +
                    result.elapsedMs +
                    " ms",
            );
            $("#scoreLabel").text(
                result.score >= 90
                    ? "Looking good"
                    : result.score >= 60
                      ? "Getting there"
                      : "Needs work",
            );
            updateLangStatus(result.language);

            var fragment = document.createDocumentFragment();
            result.issues.slice(0, MAX_ISSUES_SHOWN).forEach(function (issue) {
                fragment.appendChild(buildIssueItem(issue));
            });
            if (result.issues.length > MAX_ISSUES_SHOWN) {
                fragment.appendChild(
                    el(
                        "li",
                        "issue-more",
                        "Showing the first " +
                            MAX_ISSUES_SHOWN +
                            " of " +
                            result.issues.length +
                            " findings.",
                    ),
                );
            }
            issueList.textContent = "";
            issueList.appendChild(fragment);
            applyFilters();

            if (result.summary.total === 0) {
                $("#allClear").stop(true, true).fadeIn(200);
            } else {
                $("#allClear").hide();
            }

            renderMarkers(result.issues);
        }

        function runCheck() {
            if (!state.ready) {
                return;
            }
            clearTimeout(state.checkTimer);
            if (!ta.value.trim()) {
                resetResults();
                return;
            }
            renderResult(BugFinder.analyze(ta.value, langSelect.value));
        }

        /* ----- editing ----- */
        function saveDraftSoon() {
            if (EMBEDDED) {
                return; /* the demo never writes the visitor's draft */
            }
            clearTimeout(state.saveTimer);
            state.saveTimer = setTimeout(function () {
                try {
                    if (ta.value.length < 400000) {
                        localStorage.setItem(
                            "codelens-draft",
                            JSON.stringify({
                                code: ta.value,
                                lang: langSelect.value,
                            }),
                        );
                    }
                } catch (e) {
                    /* storage full or blocked */
                }
            }, 500);
        }

        function afterTextChange() {
            refreshGutter();
            updateCursor();
            updateStats();
            syncScroll();
        }

        function onEdit() {
            afterTextChange();
            clearCodeError();
            clearMarkers(); /* line numbers may have moved */
            if (state.hasResult) {
                $(issueList).addClass("is-stale");
                $("#staleBar").stop(true, true).slideDown(120);
            }
            if (autoCheck.checked && state.ready) {
                clearTimeout(state.checkTimer);
                state.checkTimer = setTimeout(runCheck, 600);
            }
            saveDraftSoon();
        }

        function loadText(text, lang) {
            ta.value = text;
            if (lang) {
                langSelect.value = lang;
            }
            ta.scrollTop = 0;
            ta.scrollLeft = 0;
            ta.setSelectionRange(0, 0);
            afterTextChange();
            clearCodeError();
            saveDraftSoon();
            runCheck();
        }

        function insertText(text) {
            ta.focus();
            var done = false;
            try {
                done = document.execCommand("insertText", false, text);
            } catch (err) {
                done = false;
            }
            if (!done) {
                ta.setRangeText(
                    text,
                    ta.selectionStart,
                    ta.selectionEnd,
                    "end",
                );
                onEdit();
            }
        }

        function goToLine(line) {
            var lines = ta.value.split("\n");
            if (line < 1 || line > lines.length) {
                return;
            }
            var start = 0;
            for (var i = 0; i < line - 1; i++) {
                start += lines[i].length + 1;
            }
            ta.focus();
            ta.setSelectionRange(start, start + lines[line - 1].length);
            ta.scrollTop = Math.max(
                0,
                (line - 1) * LINE_HEIGHT - ta.clientHeight / 2,
            );
            syncScroll();
            updateCursor();
            if (paper.scrollIntoView) {
                paper.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }
        }

        /* ----- file upload, copy, clear ----- */
        function readFile(file) {
            if (!file) {
                return;
            }
            var ext = (file.name.split(".").pop() || "").toLowerCase();
            if (!Object.prototype.hasOwnProperty.call(EXT_TO_LANG, ext)) {
                toast(
                    "Unsupported file. Use .js, .jsx, .html, .json or .txt",
                    "error",
                );
                return;
            }
            if (file.size > MAX_FILE_KB * 1024) {
                toast(
                    "That file is too large. The limit is " +
                        MAX_FILE_KB +
                        " KB.",
                    "error",
                );
                return;
            }
            var reader = new FileReader();
            reader.addEventListener("load", function () {
                loadText(String(reader.result), EXT_TO_LANG[ext]);
                toast("Loaded " + file.name);
            });
            reader.addEventListener("error", function () {
                toast("Could not read that file.", "error");
            });
            reader.readAsText(file);
        }

        function copyCode() {
            var text = ta.value;
            if (!text) {
                toast("There is nothing to copy yet.", "warn");
                return;
            }
            function fallback() {
                ta.select();
                var ok = false;
                try {
                    ok = document.execCommand("copy");
                } catch (err) {
                    ok = false;
                }
                toast(
                    ok
                        ? "Code copied to the clipboard."
                        : "Copy failed. Select the code and press Ctrl + C.",
                    ok ? "ok" : "error",
                );
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(function () {
                    toast("Code copied to the clipboard.");
                }, fallback);
            } else {
                fallback();
            }
        }

        /* ----- save a session to History (storage.js) ----- */
        function saveSession() {
            if (!window.CodeLensStorage) {
                return;
            }
            if (EMBEDDED) {
                toast("Saving is switched off in the demo.", "warn");
                return;
            }
            var code = ta.value;
            if (!code.trim()) {
                showCodeError(
                    "There is nothing to save yet. Type or paste some code first.",
                );
                ta.focus();
                return;
            }
            var choice = langSelect.value;
            var check = BugFinder.analyze(code, choice);
            var input = {
                code: code,
                kind: "check",
                language: check.language,
                languageChoice: choice,
                title:
                    LANG_NAMES[check.language] +
                    " · " +
                    (check.summary.total
                        ? check.summary.total +
                          (check.summary.total === 1 ? " finding" : " findings")
                        : "all clear"),
                summary: {
                    score: check.score,
                    errors: check.summary.error,
                    warnings: check.summary.warn,
                    tips: check.summary.info,
                    total: check.summary.total,
                    lines: check.lines,
                },
            };

            /* if the Converter tab is open, save the conversion instead */
            if (
                $("#panel-convert").hasClass("is-current") &&
                typeof CodeConverter !== "undefined"
            ) {
                var mode = $("#convMode").val();
                var info = CodeConverter.MODES.filter(function (m) {
                    return m.id === mode;
                })[0];
                var conv = CodeConverter.convert(mode, code, {
                    indent: parseInt($("#convIndent").val(), 10),
                    wrap: $("#convWrap").prop("checked"),
                });
                input.kind = "convert";
                input.language = info.from;
                input.title = info.label + (conv.ok ? "" : " (failed)");
                input.convert = {
                    mode: mode,
                    label: info.label,
                    ok: conv.ok,
                    outputLines: conv.stats.outputLines,
                };
            }

            var result = CodeLensStorage.save(input);
            if (!result.ok) {
                toast(result.error, "error");
                return;
            }
            toast(
                CodeLensStorage.persistent
                    ? "Saved to History."
                    : "Saved, but only until you close this tab.",
                CodeLensStorage.persistent ? "ok" : "warn",
                {
                    label: "View",
                    onClick: function () {
                        window.location.href = "/pages/history.html";
                    },
                },
            );
        }

        /* ----- rule book tab ----- */
        function buildRuleBook() {
            var rules = BugFinder.getRules();
            var fragment = document.createDocumentFragment();
            rules.forEach(function (rule) {
                var item = el("details", "rule");
                item.dataset.languages = rule.languages.join(" ");
                item.dataset.search = (
                    rule.id +
                    " " +
                    rule.title +
                    " " +
                    rule.message
                ).toLowerCase();

                var summary = document.createElement("summary");
                summary.appendChild(
                    el(
                        "span",
                        "sev sev-" + rule.severity,
                        SEV_LABEL[rule.severity],
                    ),
                );
                summary.appendChild(el("strong", "rule-title", rule.title));
                item.appendChild(summary);

                var body = el("div", "rule-body");
                body.appendChild(el("p", null, rule.message));
                var why = el("p", "issue-note");
                why.appendChild(el("b", null, "Why it matters: "));
                why.appendChild(document.createTextNode(rule.why));
                body.appendChild(why);
                body.appendChild(el("p", "issue-fix", rule.fix));

                var tags = el("p", "rule-tags");
                tags.appendChild(el("code", "rule-id", rule.id));
                rule.languages.forEach(function (lang) {
                    tags.appendChild(
                        el("span", "chip chip-sm", LANG_NAMES[lang]),
                    );
                });
                tags.appendChild(
                    el("span", "chip chip-sm", "Unit " + rule.unit),
                );
                body.appendChild(tags);

                item.appendChild(body);
                fragment.appendChild(item);
            });
            ruleList.textContent = "";
            ruleList.appendChild(fragment);
            filterRules();
        }

        function filterRules() {
            var term = ruleSearch.value.trim().toLowerCase();
            var lang = ruleLang.value;
            var total = 0,
                shown = 0;
            $(ruleList)
                .children(".rule")
                .each(function () {
                    total++;
                    var okLang =
                        lang === "all" ||
                        this.dataset.languages.split(" ").indexOf(lang) !== -1;
                    var okText =
                        !term || this.dataset.search.indexOf(term) !== -1;
                    var visible = okLang && okText;
                    $(this).toggle(visible);
                    if (visible) {
                        shown++;
                    }
                });
            $("#ruleCount").text(
                "Showing " + shown + " of " + total + " rules",
            );
            $("#ruleEmpty").toggle(shown === 0 && total > 0);
        }

        /* ----- tabs (jQuery) ----- */
        function initTabs() {
            var $tabs = $(".cl-tab");

            $tabs.on("click", function () {
                var $tab = $(this);
                if ($tab.hasClass("active")) {
                    return;
                }
                $tabs
                    .removeClass("active")
                    .attr({ "aria-selected": "false", tabindex: "-1" });
                $tab.addClass("active").attr({
                    "aria-selected": "true",
                    tabindex: "0",
                });

                var $next = $($tab.data("target"));
                $(".tab-panel.is-current")
                    .stop(true, true)
                    .removeClass("is-current")
                    .fadeOut(120, function () {
                        $next
                            .addClass("is-current")
                            .stop(true, true)
                            .fadeIn(180);
                    });
            });

            /* arrow keys move between tabs */
            $tabs.on("keydown", function (e) {
                var index = $tabs.index(this);
                if (e.key === "ArrowRight") {
                    index = (index + 1) % $tabs.length;
                } else if (e.key === "ArrowLeft") {
                    index = (index - 1 + $tabs.length) % $tabs.length;
                } else {
                    return;
                }
                e.preventDefault();
                $tabs.eq(index).trigger("focus").trigger("click");
            });
        }

        /* ----- event listeners (Unit 3) ----- */
        ta.addEventListener("input", onEdit);
        ta.addEventListener("scroll", syncScroll);
        ta.addEventListener("keyup", updateCursor);
        ta.addEventListener("click", updateCursor);
        ta.addEventListener("focus", function () {
            state.tabTrap = true;
        });

        ta.addEventListener("keydown", function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                runCheck();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
                e.preventDefault();
                saveSession();
                return;
            }
            if (e.key === "Escape") {
                state.tabTrap = false;
                return;
            }

            if (
                e.key === "Tab" &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                state.tabTrap
            ) {
                e.preventDefault();
                insertText("  ");
                return;
            }

            /* Enter keeps the indentation of the previous line */
            if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey
            ) {
                var before = ta.value.slice(0, ta.selectionStart);
                var indent = /^[ \t]*/.exec(
                    before.slice(before.lastIndexOf("\n") + 1),
                )[0];
                if (/[{(\[]\s*$/.test(before)) {
                    indent += "  ";
                }
                e.preventDefault();
                insertText("\n" + indent);
            }
        });

        form.addEventListener("submit", function (e) {
            e.preventDefault();
            if (!state.ready) {
                return;
            }
            if (!ta.value.trim()) {
                showCodeError("Please paste or type some code first.");
                ta.focus();
                return;
            }
            runCheck();
        });

        langSelect.addEventListener("change", function () {
            saveDraftSoon();
            runCheck();
        });

        autoCheck.addEventListener("change", function () {
            try {
                localStorage.setItem(
                    "codelens-autocheck",
                    autoCheck.checked ? "1" : "0",
                );
            } catch (e) {
                /* ignore */
            }
            if (autoCheck.checked) {
                runCheck();
            }
        });

        sampleSelect.addEventListener("change", function () {
            var key = sampleSelect.value;
            if (key && BugFinder.samples[key]) {
                loadText(BugFinder.samples[key], "auto");
                toast("Sample loaded.");
            }
            sampleSelect.value = "";
        });

        fileInput.addEventListener("change", function () {
            readFile(fileInput.files[0]);
            fileInput.value = "";
        });

        copyBtn.addEventListener("click", copyCode);
        $("#saveBtn").on("click", saveSession);

        clearBtn.addEventListener("click", function () {
            ta.value = "";
            afterTextChange();
            clearCodeError();
            resetResults();
            saveDraftSoon();
            ta.focus();
            toast("Editor cleared.");
        });

        /* drag a file onto the paper */
        ["dragenter", "dragover"].forEach(function (name) {
            paper.addEventListener(name, function (e) {
                e.preventDefault();
                paper.classList.add("drag");
            });
        });
        ["dragleave", "drop"].forEach(function (name) {
            paper.addEventListener(name, function (e) {
                e.preventDefault();
                paper.classList.remove("drag");
            });
        });
        paper.addEventListener("drop", function (e) {
            if (e.dataTransfer && e.dataTransfer.files.length) {
                readFile(e.dataTransfer.files[0]);
            }
        });

        /* event bubbling: ONE listener handles every button in the results list */
        issueList.addEventListener("click", function (e) {
            var button = e.target.closest("[data-action]");
            if (!button || !issueList.contains(button)) {
                return;
            }
            var item = button.closest(".issue");
            if (button.dataset.action === "goto") {
                goToLine(parseInt(item.dataset.line, 10));
            } else {
                var open = button.getAttribute("aria-expanded") === "true";
                button.setAttribute("aria-expanded", String(!open));
                item.classList.toggle("open", !open);
                $(item).find(".issue-detail").stop(true, true).slideToggle(180);
            }
        });

        /* severity filter chips */
        $(".sev-chip").on("click", function () {
            var sev = this.dataset.sev;
            state.filters[sev] = !state.filters[sev];
            this.setAttribute("aria-pressed", String(state.filters[sev]));
            applyFilters();
        });

        ruleSearch.addEventListener("input", filterRules);
        ruleLang.addEventListener("change", filterRules);

        initConverter({
            ta: ta,
            autoCheck: autoCheck,
            toast: toast,
            loadText: loadText,
            goToLine: goToLine,
        });

        window.addEventListener("resize", refreshGutter);

        initTabs();

        /* ----- start-up ----- */
        try {
            autoCheck.checked =
                localStorage.getItem("codelens-autocheck") !== "0";
        } catch (e) {
            /* ignore */
        }
        afterTextChange();
        updateLangStatus(null);

        BugFinder.loadRules()
            .then(function () {
                state.ready = true;
                checkBtn.disabled = false;
                buildRuleBook();

                var draft = null;
                try {
                    var raw = EMBEDDED
                        ? null /* the demo never reads the visitor's draft */
                        : localStorage.getItem("codelens-draft");
                    draft = raw ? JSON.parse(raw) : null;
                } catch (e) {
                    draft = null;
                }

                /* ?open=ID  means a session was chosen on the History page */
                var openId = new URLSearchParams(window.location.search).get(
                    "open",
                );
                var opened =
                    openId && window.CodeLensStorage && !EMBEDDED
                        ? CodeLensStorage.get(openId)
                        : null;

                if (opened) {
                    ta.value = opened.code;
                    langSelect.value = opened.languageChoice || "auto";
                    if (!langSelect.value) {
                        langSelect.value = "auto";
                    }
                } else if (
                    draft &&
                    typeof draft.code === "string" &&
                    draft.code.trim()
                ) {
                    ta.value = draft.code;
                    langSelect.value = draft.lang || "auto";
                    if (!langSelect.value) {
                        langSelect.value = "auto";
                    }
                } else {
                    ta.value = BugFinder.samples.js;
                }
                afterTextChange();
                runCheck();

                if (opened) {
                    saveDraftSoon();
                    window.history.replaceState(
                        null,
                        "",
                        window.location.pathname,
                    );
                    toast("Opened \u201c" + opened.title + "\u201d.");
                    if (opened.kind === "convert" && opened.convert) {
                        var modeBox = document.getElementById("convMode");
                        modeBox.value = opened.convert.mode;
                        $(modeBox).trigger("change");
                        $("#tab-convert").trigger("click");
                    }
                }
            })
            .catch(function (error) {
                $("#emptyState h2").text("Could not load the rules");
                $("#emptyState p").text(
                    "Open the site with Live Server or from Vercel, not by double-clicking the file. (" +
                        error.message +
                        ")",
                );
                toast("rules.json could not be loaded.", "error");
            });
    }

    /* ==========================================================
     EDITOR PAGE: the Converter tab
     ========================================================== */
    function initConverter(ctx) {
        if (typeof CodeConverter === "undefined") {
            return;
        }

        var modeSelect = document.getElementById("convMode");
        var indentSelect = document.getElementById("convIndent");
        var wrapSwitch = document.getElementById("convWrap");
        var wrapBox = document.getElementById("convWrapBox");
        var out = document.getElementById("convOut");
        var warnList = document.getElementById("convWarnList");
        var state = { userPicked: false, timer: null, last: null };

        /* fill the dropdown from the converter's own list of modes */
        var markup = document.createElement("optgroup");
        markup.label = "Markup";
        var data = document.createElement("optgroup");
        data.label = "Data";
        CodeConverter.MODES.forEach(function (mode) {
            var option = el("option", null, mode.label);
            option.value = mode.id;
            (mode.from === "json" || mode.from === "js"
                ? data
                : markup
            ).appendChild(option);
        });
        modeSelect.appendChild(markup);
        modeSelect.appendChild(data);

        function modeInfo() {
            return CodeConverter.MODES.filter(function (m) {
                return m.id === modeSelect.value;
            })[0];
        }

        function syncWrap() {
            $(wrapBox).toggle(modeInfo().to === "jsx");
        }

        function show(which) {
            $("#convEmpty").toggle(which === "empty");
            $("#convError").toggle(which === "error");
            $("#convResult").toggle(which === "result");
        }

        function renderWarnings(list) {
            warnList.textContent = "";
            var fragment = document.createDocumentFragment();
            list.forEach(function (w) {
                var li = el("li", "conv-note");
                li.appendChild(
                    el(
                        "span",
                        "sev sev-" + (w.level === "warn" ? "warn" : "info"),
                        w.level === "warn" ? "warning" : "note",
                    ),
                );
                li.appendChild(el("span", "conv-note-text", w.message));
                if (w.line) {
                    var go = el("button", "issue-go-link", "line " + w.line);
                    go.type = "button";
                    go.dataset.line = String(w.line);
                    li.appendChild(go);
                }
                fragment.appendChild(li);
            });
            warnList.appendChild(fragment);

            var warnings = list.filter(function (w) {
                return w.level === "warn";
            }).length;
            $("#convWarnBox")
                .toggle(list.length > 0)
                .prop("open", warnings > 0);
            $("#convWarnCount").text(
                list.length +
                    (list.length === 1 ? " note" : " notes") +
                    (warnings
                        ? " (" +
                          warnings +
                          (warnings === 1 ? " warning)" : " warnings)")
                        : ""),
            );
        }

        function run() {
            clearTimeout(state.timer);
            var code = ctx.ta.value;
            if (!code.trim()) {
                state.last = null;
                $("#convEmpty h2").text("The editor is empty");
                $("#convEmpty p").text(
                    "Paste some code on the left, or press Load an example.",
                );
                show("empty");
                return;
            }
            var result = CodeConverter.convert(modeSelect.value, code, {
                indent: parseInt(indentSelect.value, 10),
                wrap: wrapSwitch.checked,
            });
            state.last = result;

            if (!result.ok) {
                $("#convErrorText").text(
                    result.error.message +
                        (result.error.line
                            ? " (line " + result.error.line + ")"
                            : ""),
                );
                $("#convErrorGo")
                    .toggle(Boolean(result.error.line))
                    .data("line", result.error.line);
                show("error");
                return;
            }
            out.textContent = result.output;
            $("#convBadge").text(modeInfo().label);
            $("#convMeta").text(
                result.stats.inputLines +
                    " → " +
                    result.stats.outputLines +
                    " lines" +
                    (result.stats.elements
                        ? " · " + result.stats.elements + " elements"
                        : ""),
            );
            renderWarnings(result.warnings);
            show("result");
        }

        /* pick a sensible conversion when the tab is opened */
        function pickMode() {
            if (!state.userPicked) {
                modeSelect.value = CodeConverter.suggestMode(ctx.ta.value);
            }
            syncWrap();
        }

        function download() {
            if (!state.last || !state.last.ok) {
                return;
            }
            var blob = new Blob([state.last.output], {
                type: "text/plain;charset=utf-8",
            });
            var url = URL.createObjectURL(blob);
            var link = document.createElement("a");
            var name = "converted." + state.last.ext;
            link.href = url;
            link.download = name;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(function () {
                URL.revokeObjectURL(url);
            }, 1000);
            ctx.toast("Downloaded " + name);
        }

        function copyOutput() {
            if (!state.last || !state.last.ok) {
                return;
            }
            var text = state.last.output;
            function fallback() {
                var range = document.createRange();
                range.selectNodeContents(out);
                var selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                var ok = false;
                try {
                    ok = document.execCommand("copy");
                } catch (err) {
                    ok = false;
                }
                ctx.toast(
                    ok
                        ? "Converted code copied."
                        : "Copy failed. Select the code and press Ctrl + C.",
                    ok ? "ok" : "error",
                );
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(function () {
                    ctx.toast("Converted code copied.");
                }, fallback);
            } else {
                fallback();
            }
        }

        /* events */
        $("#tab-convert").on("click", function () {
            pickMode();
            run();
        });
        $("#convRun").on("click", run);
        $(modeSelect).on("change", function () {
            state.userPicked = true;
            syncWrap();
            run();
        });
        $(indentSelect).on("change", run);
        $(wrapSwitch).on("change", run);

        $("#convExample").on("click", function () {
            if (!state.userPicked) {
                state.userPicked = true;
            }
            ctx.loadText(CodeConverter.samples[modeSelect.value], "auto");
            run();
        });

        $("#convUse").on("click", function () {
            if (!state.last || !state.last.ok) {
                return;
            }
            ctx.loadText(state.last.output, "auto");
            state.userPicked = false;
            pickMode();
            run();
            ctx.toast("The converted code is now in the editor.");
        });

        $("#convCopy").on("click", copyOutput);
        $("#convDownload").on("click", download);
        $("#convErrorGo").on("click", function () {
            ctx.goToLine(Number($(this).data("line")));
        });

        /* one listener for every "line N" button in the notes (event bubbling) */
        warnList.addEventListener("click", function (e) {
            var button = e.target.closest("[data-line]");
            if (button) {
                ctx.goToLine(parseInt(button.dataset.line, 10));
            }
        });

        /* convert again while typing, but only if this tab is open */
        ctx.ta.addEventListener("input", function () {
            if (
                ctx.autoCheck.checked &&
                $("#panel-convert").hasClass("is-current")
            ) {
                clearTimeout(state.timer);
                state.timer = setTimeout(run, 600);
            }
        });

        modeSelect.value = "jsx-html";
        syncWrap();
    }

    /* ==========================================================
     HISTORY PAGE
     ========================================================== */
    function initHistory() {
        if (typeof CodeLensStorage === "undefined") {
            return;
        }
        var S = CodeLensStorage;

        var cardsEl = document.getElementById("sessionCards");
        var tableBody = document.getElementById("sessionTableBody");
        var searchInput = document.getElementById("searchInput");
        var langFilter = document.getElementById("langFilter");
        var kindFilter = document.getElementById("kindFilter");
        var sortSelect = document.getElementById("sortSelect");
        var starredOnly = document.getElementById("starredOnly");
        var importInput = document.getElementById("importInput");
        var overlay = document.getElementById("dropOverlay");

        var state = {
            view: "cards",
            query: "",
            lang: "all",
            kind: "all",
            sort: "new",
            starred: false,
            searchTimer: null,
        };
        try {
            state.view =
                localStorage.getItem("codelens-history-view") === "table"
                    ? "table"
                    : "cards";
        } catch (e) {
            /* ignore */
        }

        var LANG_LABEL = {
            js: "JavaScript",
            jsx: "React JSX",
            html: "HTML",
            json: "JSON",
            pug: "PUG",
        };
        var SORT_LABEL = {
            new: "newest first",
            old: "oldest first",
            best: "best score first",
            worst: "lowest score first",
            title: "A to Z",
        };

        function plural(n, word) {
            return n + " " + word + (n === 1 ? "" : "s");
        }

        function scoreClass(score) {
            return score >= 90 ? "good" : score >= 60 ? "ok" : "bad";
        }

        function findingsText(s) {
            if (s.kind === "convert") {
                return s.convert
                    ? s.convert.ok
                        ? s.convert.outputLines + " lines out"
                        : "Could not convert"
                    : "—";
            }
            if (!s.summary) {
                return "—";
            }
            if (s.summary.total === 0) {
                return "All clear";
            }
            return (
                plural(s.summary.errors, "error") +
                " · " +
                plural(s.summary.warnings, "warning") +
                " · " +
                plural(s.summary.tips, "tip")
            );
        }

        function previewCode(code) {
            return code
                .split("\n")
                .slice(0, 5)
                .map(function (line) {
                    return line.length > 90 ? line.slice(0, 90) + "…" : line;
                })
                .join("\n");
        }

        function fullDate(ms) {
            return new Date(ms).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
            });
        }

        function scorePill(s) {
            if (s.kind === "convert") {
                var okc = s.convert && s.convert.ok;
                return el(
                    "span",
                    "score-pill " + (okc ? "good" : "bad"),
                    okc ? "OK" : "Failed",
                );
            }
            if (!s.summary) {
                return el("span", "score-pill none", "—");
            }
            return el(
                "span",
                "score-pill " + scoreClass(s.summary.score),
                String(s.summary.score),
            );
        }

        /* ----- which sessions are shown? ----- */
        function visibleSessions(all) {
            var q = state.query.trim().toLowerCase();
            var list = all.filter(function (s) {
                if (state.lang !== "all" && s.language !== state.lang) {
                    return false;
                }
                if (state.kind !== "all" && s.kind !== state.kind) {
                    return false;
                }
                if (state.starred && !s.starred) {
                    return false;
                }
                return (
                    !q ||
                    s.title.toLowerCase().indexOf(q) !== -1 ||
                    s.code.toLowerCase().indexOf(q) !== -1
                );
            });
            function score(s) {
                return s.summary ? s.summary.score : null;
            }
            list.sort(function (a, b) {
                if (state.sort === "old") {
                    return a.updated - b.updated;
                }
                if (state.sort === "title") {
                    return a.title.localeCompare(b.title);
                }
                if (state.sort === "best" || state.sort === "worst") {
                    var x = score(a),
                        y = score(b);
                    if (x === null && y === null) {
                        return b.updated - a.updated;
                    }
                    if (x === null) {
                        return 1;
                    }
                    if (y === null) {
                        return -1;
                    }
                    return state.sort === "best" ? y - x : x - y;
                }
                return b.updated - a.updated;
            });
            return list;
        }

        /* ----- building the DOM (Unit 3) ----- */
        function starButton(s) {
            var star = el(
                "button",
                "star" + (s.starred ? " on" : ""),
                s.starred ? "★" : "☆",
            );
            star.type = "button";
            star.dataset.action = "star";
            star.setAttribute("aria-pressed", String(s.starred));
            star.setAttribute(
                "aria-label",
                (s.starred ? "Remove the star from " : "Star ") + s.title,
            );
            return star;
        }

        function actionButton(label, action, extra) {
            var b = el("button", "btn btn-sm " + (extra || "btn-ghost"), label);
            b.type = "button";
            b.dataset.action = action;
            return b;
        }

        function buildCard(s) {
            var col = el("div", "col-md-6 col-xl-4");
            var card = el("article", "session glass");
            card.dataset.id = s.id;

            var head = el("div", "session-head");
            head.appendChild(starButton(s));
            head.appendChild(el("h3", "session-title", s.title));
            card.appendChild(head);

            var meta = el("div", "session-meta");
            meta.appendChild(
                el(
                    "span",
                    "chip chip-sm",
                    LANG_LABEL[s.language] || s.language,
                ),
            );
            meta.appendChild(
                el(
                    "span",
                    "chip chip-sm",
                    s.kind === "convert" ? "Conversion" : "Bug check",
                ),
            );
            var when = el("span", "session-when", timeAgo(s.updated));
            when.title = fullDate(s.updated);
            meta.appendChild(when);
            card.appendChild(meta);

            var stats = el("div", "session-stats");
            stats.appendChild(scorePill(s));
            stats.appendChild(el("span", "session-findings", findingsText(s)));
            card.appendChild(stats);

            card.appendChild(el("pre", "session-code", previewCode(s.code)));

            var actions = el("div", "session-actions");
            actions.appendChild(actionButton("Open", "open", "btn-lens"));
            actions.appendChild(actionButton("Rename", "rename"));
            actions.appendChild(actionButton("Export", "export"));
            actions.appendChild(
                actionButton("Delete", "delete", "btn-ghost btn-danger-soft"),
            );
            card.appendChild(actions);

            col.appendChild(card);
            return col;
        }

        function buildRow(s) {
            var tr = document.createElement("tr");
            tr.dataset.id = s.id;

            var nameCell = document.createElement("td");
            nameCell.className = "row-name";
            nameCell.appendChild(starButton(s));
            nameCell.appendChild(el("span", "row-title", s.title));
            tr.appendChild(nameCell);

            var type = document.createElement("td");
            type.textContent =
                s.kind === "convert" ? "Conversion" : "Bug check";
            tr.appendChild(type);

            var lang = document.createElement("td");
            lang.appendChild(
                el(
                    "span",
                    "chip chip-sm",
                    LANG_LABEL[s.language] || s.language,
                ),
            );
            tr.appendChild(lang);

            var score = document.createElement("td");
            score.appendChild(scorePill(s));
            tr.appendChild(score);

            var finds = document.createElement("td");
            finds.className = "row-finds";
            finds.textContent = findingsText(s);
            tr.appendChild(finds);

            var date = document.createElement("td");
            date.textContent = timeAgo(s.updated);
            date.title = fullDate(s.updated);
            tr.appendChild(date);

            var actions = document.createElement("td");
            actions.className = "row-actions";
            actions.appendChild(actionButton("Open", "open", "btn-lens"));
            actions.appendChild(actionButton("Rename", "rename"));
            actions.appendChild(actionButton("Export", "export"));
            actions.appendChild(
                actionButton("Delete", "delete", "btn-ghost btn-danger-soft"),
            );
            tr.appendChild(actions);
            return tr;
        }

        /* count up to a number (jQuery .animate on a plain object) */
        function countTo(id, value) {
            var node = document.getElementById(id);
            var from = Number(node.dataset.value || 0);
            node.dataset.value = String(value);
            $({ n: from })
                .stop(true)
                .animate(
                    { n: value },
                    {
                        duration: 350,
                        step: function (now) {
                            node.textContent = Math.round(now);
                        },
                        complete: function () {
                            node.textContent = value;
                        },
                    },
                );
        }

        function updateStats() {
            var st = S.stats();
            countTo("statSessions", st.count);
            countTo("statStarred", st.starred);
            $("#statAvg").text(st.avgScore === null ? "—" : st.avgScore);
            $("#statUsage").text(
                st.bytes < 1024
                    ? st.bytes + " B"
                    : (st.bytes / 1024).toFixed(1) + " KB",
            );
            var percent = st.bytes ? Math.max(2, st.percent) : 0;
            $("#usageFill")
                .css("width", percent + "%")
                .toggleClass("warn", st.percent > 70);
        }

        function render() {
            var all = S.list();
            var shown = visibleSessions(all);
            var hasAny = all.length > 0;
            var cardsMode = state.view === "cards";

            updateStats();
            $("#emptyHistory").toggle(!hasAny);
            $("#noMatches").toggle(hasAny && shown.length === 0);
            $("#resultCount").text(
                hasAny ? "Showing " + shown.length + " of " + all.length : "",
            );
            $("#viewCards").attr("aria-pressed", String(cardsMode));
            $("#viewTable").attr("aria-pressed", String(!cardsMode));
            $("#sessionCards").toggle(cardsMode && shown.length > 0);
            $("#sessionTableWrap").toggle(!cardsMode && shown.length > 0);

            cardsEl.textContent = "";
            tableBody.textContent = "";
            var fragment = document.createDocumentFragment();
            if (cardsMode) {
                shown.forEach(function (s) {
                    fragment.appendChild(buildCard(s));
                });
                cardsEl.appendChild(fragment);
            } else {
                shown.forEach(function (s) {
                    fragment.appendChild(buildRow(s));
                });
                tableBody.appendChild(fragment);

                var scored = shown.filter(function (s) {
                    return s.summary;
                });
                var avg = scored.length
                    ? Math.round(
                          scored.reduce(function (sum, s) {
                              return sum + s.summary.score;
                          }, 0) / scored.length,
                      )
                    : null;
                var found = scored.reduce(function (sum, s) {
                    return sum + s.summary.total;
                }, 0);
                $("#tableCaption").text(
                    "Saved sessions, " + SORT_LABEL[state.sort],
                );
                $("#footCount").text(plural(shown.length, "session"));
                $("#footAvg").text(avg === null ? "—" : "avg " + avg);
                $("#footFindings").text(plural(found, "finding"));
            }
        }

        /* ----- actions on one session ----- */
        function startRename(host, id) {
            var s = S.get(id);
            var target = host.querySelector(".session-title, .row-title");
            if (!s || !target) {
                return;
            }
            var input = document.createElement("input");
            input.type = "text";
            input.className = "form-control form-control-sm rename-input";
            input.value = s.title;
            input.maxLength = 120;
            input.setAttribute("aria-label", "Session name");
            target.replaceWith(input);
            input.focus();
            input.select();

            var finished = false;
            function finish(save) {
                if (finished) {
                    return;
                }
                finished = true;
                var name = input.value.trim();
                if (save && !name) {
                    toast("A name cannot be empty.", "warn");
                } else if (save && name !== s.title) {
                    var result = S.update(id, { title: name });
                    toast(
                        result.ok ? "Renamed." : result.error,
                        result.ok ? "ok" : "error",
                    );
                }
                render();
            }
            input.addEventListener("keydown", function (e) {
                if (e.key === "Enter") {
                    e.preventDefault();
                    finish(true);
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    finish(false);
                }
            });
            input.addEventListener("blur", function () {
                finish(true);
            });
        }

        function deleteWithUndo(host, id) {
            $(host)
                .stop(true, true)
                .fadeOut(160, function () {
                    var removed = S.remove(id);
                    if (!removed) {
                        render();
                        return;
                    }
                    toast(
                        "Deleted \u201c" + removed.session.title + "\u201d.",
                        "warn",
                        {
                            label: "Undo",
                            onClick: function () {
                                S.restore(removed.session, removed.index);
                                toast("Restored.");
                            },
                        },
                    );
                });
        }

        function fileName(title) {
            var slug = title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-+|-+$/g, "")
                .slice(0, 40);
            return "codelens-" + (slug || "session") + ".json";
        }

        function onAction(e) {
            var button = e.target.closest("[data-action]");
            if (!button) {
                return;
            }
            var host = button.closest("[data-id]");
            if (!host) {
                return;
            }
            var id = host.dataset.id,
                s = S.get(id);
            if (!s) {
                render();
                return;
            }

            switch (button.dataset.action) {
                case "open":
                    window.location.href =
                        "/pages/editor.html?open=" + encodeURIComponent(id);
                    break;
                case "star":
                    S.update(id, { starred: !s.starred });
                    break;
                case "rename":
                    startRename(host, id);
                    break;
                case "export":
                    downloadText(S.exportOne(id), fileName(s.title));
                    toast("Exported \u201c" + s.title + "\u201d.");
                    break;
                case "delete":
                    deleteWithUndo(host, id);
                    break;
            }
        }

        cardsEl.addEventListener("click", onAction);
        tableBody.addEventListener("click", onAction);

        /* double-click a name to rename it */
        function onDouble(e) {
            var name = e.target.closest(".session-title, .row-title");
            var host = name && name.closest("[data-id]");
            if (host) {
                startRename(host, host.dataset.id);
            }
        }
        cardsEl.addEventListener("dblclick", onDouble);
        tableBody.addEventListener("dblclick", onDouble);

        /* ----- export all / delete all ----- */
        function exportEverything() {
            var count = S.stats().count;
            if (!count) {
                toast("There is nothing to export yet.", "warn");
                return false;
            }
            var day = new Date().toISOString().slice(0, 10);
            downloadText(S.exportAll(), "codelens-sessions-" + day + ".json");
            toast("Exported " + plural(count, "session") + ".");
            return true;
        }

        $("#exportBtn").on("click", exportEverything);

        $("#clearBtn").on("click", function () {
            var count = S.stats().count;
            if (!count) {
                toast("There is nothing to delete.", "warn");
                return;
            }
            showDialog({
                title: "Delete all sessions?",
                body:
                    "This removes all " +
                    plural(count, "saved session") +
                    " from this browser. It cannot be undone. Tip: export a backup file first.",
                buttons: [
                    { label: "Cancel", value: null },
                    { label: "Delete all", value: "delete", kind: "danger" },
                    {
                        label: "Export, then delete",
                        value: "export",
                        kind: "primary",
                    },
                ],
            }).then(function (choice) {
                if (!choice) {
                    return;
                }
                if (choice === "export" && !exportEverything()) {
                    return;
                }
                S.clear();
                toast("All sessions were deleted.", "warn");
            });
        });

        /* ----- import ----- */
        function importFile(file) {
            if (!file) {
                return;
            }
            if (!/\.json$/i.test(file.name)) {
                toast(
                    "Please choose a .json file exported from CodeLens.",
                    "error",
                );
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                toast("That file is too large. The limit is 5 MB.", "error");
                return;
            }

            var reader = new FileReader();
            reader.addEventListener("error", function () {
                toast("Could not read that file.", "error");
            });
            reader.addEventListener("load", function () {
                var parsed = S.parseImport(String(reader.result));
                if (!parsed.ok) {
                    showDialog({
                        title: "This file cannot be imported",
                        body: parsed.error,
                        buttons: [
                            { label: "OK", value: null, kind: "primary" },
                        ],
                    });
                    return;
                }
                var fresh = S.countNew(parsed.sessions);
                var already = parsed.sessions.length - fresh;
                var current = S.stats().count;

                var body = document.createElement("ul");
                body.className = "dialog-list";
                [
                    plural(parsed.sessions.length, "session") +
                        " found in " +
                        file.name,
                    plural(fresh, "new session") + " can be added",
                    already + " already saved here (they will be skipped)",
                ].forEach(function (line) {
                    body.appendChild(el("li", null, line));
                });
                if (parsed.invalid) {
                    body.appendChild(
                        el(
                            "li",
                            null,
                            plural(parsed.invalid, "item") +
                                " could not be read and will be ignored",
                        ),
                    );
                }

                showDialog({
                    title: "Import sessions",
                    body: body,
                    buttons: [
                        { label: "Cancel", value: null },
                        {
                            label: "Replace all " + current,
                            value: "replace",
                            kind: "danger",
                            disabled:
                                parsed.sessions.length === 0 || current === 0,
                        },
                        {
                            label: fresh
                                ? "Add " + fresh + " new"
                                : "Nothing new to add",
                            value: "merge",
                            kind: "primary",
                            disabled: fresh === 0,
                        },
                    ],
                }).then(function (choice) {
                    if (!choice) {
                        return;
                    }
                    var result = S.importSessions(parsed.sessions, choice);
                    if (!result.ok) {
                        toast(result.error, "error");
                        return;
                    }
                    toast(
                        choice === "replace"
                            ? "Replaced " +
                                  plural(result.replaced, "session") +
                                  " with " +
                                  plural(result.added, "imported session") +
                                  "."
                            : "Imported " +
                                  plural(result.added, "session") +
                                  (result.skipped
                                      ? ", skipped " + result.skipped
                                      : "") +
                                  ".",
                    );
                });
            });
            reader.readAsText(file);
        }

        importInput.addEventListener("change", function () {
            importFile(importInput.files[0]);
            importInput.value = "";
        });

        /* drag a file anywhere on the page */
        var dragDepth = 0;
        function hasFiles(e) {
            return (
                e.dataTransfer &&
                [].slice.call(e.dataTransfer.types || []).indexOf("Files") !==
                    -1
            );
        }
        window.addEventListener("dragenter", function (e) {
            if (!hasFiles(e)) {
                return;
            }
            e.preventDefault();
            dragDepth++;
            $(overlay).stop(true, true).fadeIn(120);
        });
        window.addEventListener("dragover", function (e) {
            if (hasFiles(e)) {
                e.preventDefault();
            }
        });
        window.addEventListener("dragleave", function (e) {
            if (!hasFiles(e)) {
                return;
            }
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) {
                $(overlay).stop(true, true).fadeOut(120);
            }
        });
        window.addEventListener("drop", function (e) {
            if (!hasFiles(e)) {
                return;
            }
            e.preventDefault();
            dragDepth = 0;
            $(overlay).stop(true, true).fadeOut(120);
            importFile(e.dataTransfer.files[0]);
        });

        /* ----- filters and layout ----- */
        document
            .getElementById("filterForm")
            .addEventListener("submit", function (e) {
                e.preventDefault();
            });

        searchInput.addEventListener("input", function () {
            clearTimeout(state.searchTimer);
            state.searchTimer = setTimeout(function () {
                state.query = searchInput.value;
                render();
            }, 150);
        });
        langFilter.addEventListener("change", function () {
            state.lang = langFilter.value;
            render();
        });
        kindFilter.addEventListener("change", function () {
            state.kind = kindFilter.value;
            render();
        });
        sortSelect.addEventListener("change", function () {
            state.sort = sortSelect.value;
            render();
        });
        starredOnly.addEventListener("change", function () {
            state.starred = starredOnly.checked;
            render();
        });

        function setView(view) {
            state.view = view;
            try {
                localStorage.setItem("codelens-history-view", view);
            } catch (e) {
                /* ignore */
            }
            render();
            $(view === "cards" ? "#sessionCards" : "#sessionTableWrap")
                .hide()
                .fadeIn(160);
        }
        $("#viewCards").on("click", function () {
            if (state.view !== "cards") {
                setView("cards");
            }
        });
        $("#viewTable").on("click", function () {
            if (state.view !== "table") {
                setView("table");
            }
        });

        /* when the data changes (also in another tab), draw the page again */
        S.onChange(render);

        if (S.lastError) {
            toast(S.lastError, "warn");
        }
        if (!S.persistent) {
            toast(
                "Your browser blocks storage, so sessions will be lost when you close this tab.",
                "warn",
            );
        }
        render();
    }

    /* ==========================================================
     STEP 7 - modern ES6 code for the Rules page and the Help page.
     Older code above uses "var" on purpose (ES5 style). This block
     uses ES6: const / let, arrow functions, template literals,
     default parameters, destructuring, spread, Set, a class,
     async / await, for...of, for...in and do...while.
     ========================================================== */
    const FEEDBACK_KEY = "codelens-feedback";
    const FEEDBACK_MAX = 50;
    const MAX_SHOTS = 3;
    const MAX_SHOT_BYTES = 2 * 1024 * 1024;
    /* Unit 2 e-mail pattern. It accepts sub-domains such as a@mail.site.com */
    const EMAIL_RE = /^[\w.-]+@[\w-]+(\.[\w-]+)*\.[a-zA-Z]{2,}$/;

    /* querySelectorAll that returns a real array */
    const qsa = (selector, root = document) => [
        ...root.querySelectorAll(selector),
    ];

    /* text with every match wrapped in <mark> (built with DOM calls, never innerHTML) */
    const highlight = (text, query) => {
        const frag = document.createDocumentFragment();
        const source = String(text);
        const needle = query.trim().toLowerCase();
        if (!needle) {
            frag.append(source);
            return frag;
        }
        const lower = source.toLowerCase();
        let from = 0;
        do {
            const at = lower.indexOf(needle, from);
            if (at === -1) {
                frag.append(source.slice(from));
                break;
            }
            frag.append(source.slice(from, at));
            frag.append(el("mark", "", source.slice(at, at + needle.length)));
            from = at + needle.length;
        } while (from < source.length);
        return frag;
    };

    const readAsDataURL = (file) =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });

    /* ==========================================================
     RULES PAGE
     ========================================================== */
    async function initRules() {
        const body = document.getElementById("ruleBody");
        const caption = document.getElementById("ruleCaption");
        const foot = document.getElementById("ruleFoot");
        const form = document.getElementById("ruleFilters");
        const unitBox = document.getElementById("fUnit");
        let rules = [];

        const render = () => {
            const {
                q = "",
                lang = "",
                sev = "",
                unit = "",
            } = Object.fromEntries(new FormData(form));
            const needle = q.trim().toLowerCase();

            const shown = rules.filter(
                (r) =>
                    (!lang || r.languages.includes(lang)) &&
                    (!sev || r.severity === sev) &&
                    (!unit || String(r.unit) === unit) &&
                    (!needle ||
                        [r.id, r.title, r.message, r.fix]
                            .join(" ")
                            .toLowerCase()
                            .includes(needle)),
            );

            const rows = shown.map((r) => {
                const tr = el("tr");

                const ruleCell = el("td");
                const title = el("strong");
                title.append(highlight(r.title, q));
                const id = el("code");
                id.append(highlight(r.id, q));
                ruleCell.append(title, el("br"), id);

                const langCell = el("td");
                for (const code of r.languages) {
                    langCell.append(
                        el("span", "chip chip-sm", LANG_NAMES[code]),
                    );
                }

                const sevCell = el("td");
                sevCell.append(
                    el("span", `sev sev-${r.severity}`, SEV_LABEL[r.severity]),
                );

                const unitCell = el("td", "", `Unit ${r.unit}`);

                const msgCell = el("td");
                const message = el("div");
                message.append(highlight(r.message, q));
                const fix = el("small", "d-block text-muted");
                fix.append("Fix: ", highlight(r.fix, q));
                msgCell.append(message, fix);

                tr.append(ruleCell, langCell, sevCell, unitCell, msgCell);
                return tr;
            });

            if (!rows.length) {
                const tr = el("tr");
                const td = el(
                    "td",
                    "text-center py-4",
                    "No rules match these filters.",
                );
                td.colSpan = 5;
                tr.append(td);
                rows.push(tr);
            }
            body.replaceChildren(...rows);

            const counts = { error: 0, warn: 0, info: 0 };
            shown.forEach((r) => counts[r.severity]++);
            caption.textContent = `Showing ${shown.length} of ${rules.length} rules`;
            foot.textContent = `${counts.error} errors, ${counts.warn} warnings, ${counts.info} tips`;

            /* keep the filters in the address bar */
            const next = new URLSearchParams();
            for (const [key, value] of Object.entries({ q, lang, sev, unit })) {
                if (value) {
                    next.set(key, value);
                }
            }
            const query = next.toString();
            window.history.replaceState(
                null,
                "",
                window.location.pathname + (query ? `?${query}` : ""),
            );
        };

        try {
            const response = await fetch("/assets/data/rules.json");
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            rules = (await response.json()).rules;
        } catch (error) {
            caption.textContent =
                "The rules could not be loaded. Open the site with Live Server or from Vercel.";
            toast("rules.json could not be loaded.", "error");
            return;
        }

        /* the Unit menu is built from the data */
        const units = [...new Set(rules.map((r) => r.unit))].sort(
            (a, b) => a - b,
        );
        for (const u of units) {
            unitBox.append(new Option(`Unit ${u}`, String(u)));
        }

        /* read ?q=&lang=&sev=&unit= from the address */
        const params = new URLSearchParams(window.location.search);
        for (const name of ["q", "lang", "sev", "unit"]) {
            form.elements.namedItem(name).value = params.get(name) || "";
        }

        form.addEventListener("input", render);
        form.addEventListener("change", render);
        form.addEventListener("submit", (e) => e.preventDefault());
        form.addEventListener("reset", () => setTimeout(render, 0));
        render();
    }

    /* side menu: the link of the section on screen gets the pink mark */
    function initPageMenu() {
        const links = qsa("#pageMenu a");
        if (!links.length || !("IntersectionObserver" in window)) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        links.forEach((a) =>
                            a.classList.toggle(
                                "active",
                                a.hash === `#${entry.target.id}`,
                            ),
                        );
                    }
                }
            },
            { rootMargin: "-20% 0px -65% 0px" },
        );
        links.forEach((a) => {
            const target = document.querySelector(a.hash);
            if (target) {
                observer.observe(target);
            }
        });
    }

    /* "Try it" box in the JSON section (Unit 5: parse and stringify inside try / catch) */
    function initJsonTry() {
        const $box = $("#jsonTry");
        const $out = $("#jsonResult");
        $("#jsonCheck").on("click", () => {
            try {
                const parsed = JSON.parse($box.val());
                $box.val(JSON.stringify(parsed, null, 2));
                $out.text("Valid JSON. It was tidied up.").attr(
                    "class",
                    "json-result ok",
                );
            } catch (error) {
                $out.text(`Invalid JSON: ${error.message}`).attr(
                    "class",
                    "json-result bad",
                );
            }
        });
    }

    /* "Where each unit is used" (rules page), built from coverage.json */
    async function initUnitMap() {
        const box = document.getElementById("unitMap");
        if (!box) {
            return;
        }
        const pending = document.getElementById("unitsPending");
        try {
            const response = await fetch(box.dataset.src);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const { units } = await response.json();
            const grid = el("div", "unit-grid");
            for (const u of units) {
                const card = el("article", "unit-card glass");
                const head = el("h3", "h5");
                head.append(
                    el("span", "chip chip-sm", `Unit ${u.unit}`),
                    " ",
                    u.title,
                );
                const list = el("ul", "unit-uses mb-0");
                for (const use of u.uses) {
                    const li = el("li");
                    const link = el("a", "", use.page);
                    link.href = use.href;
                    li.append(link, ` — ${use.what}`);
                    list.append(li);
                }
                card.append(head, list);
                grid.append(card);
            }
            box.replaceChildren(grid);
        } catch (error) {
            if (pending) {
                pending.textContent =
                    "The unit map could not be loaded. Open the site with Live Server or from Vercel.";
            }
        }
    }

    /* ==========================================================
     HELP PAGE: the feedback form
     ========================================================== */
    class FeedbackBox {
        constructor(form) {
            this.form = form;
            this.last = null; /* the note that was just sent */
            this.shots = []; /* [{ name, size }] of the chosen images */
            this.fileRun = 0;
            this.bind();
            this.updateCounter();
            this.updateRating();
            this.syncSubmit();
            this.renderSaved();
        }

        /* ----- storage (Unit 5: JSON in localStorage) ----- */
        static load() {
            try {
                const list = JSON.parse(
                    localStorage.getItem(FEEDBACK_KEY) || "[]",
                );
                return Array.isArray(list) ? list : [];
            } catch (error) {
                return [];
            }
        }

        static store(list) {
            try {
                localStorage.setItem(
                    FEEDBACK_KEY,
                    JSON.stringify(list.slice(0, FEEDBACK_MAX)),
                );
                return true;
            } catch (error) {
                return false;
            }
        }

        field(name) {
            return this.form.elements.namedItem(name);
        }

        /* ----- validation (Unit 3: ValidityState, checkValidity, setCustomValidity) ----- */
        messageFor(field) {
            const v = field.validity;
            if (v.valueMissing) {
                if (field.type === "checkbox") {
                    return "Please tick this box to continue.";
                }
                return field.type === "radio"
                    ? "Please choose one."
                    : "This field is required.";
            }
            if (v.typeMismatch) {
                return "Use a format like name@example.com.";
            }
            if (v.tooShort) {
                return `Write at least ${field.minLength} characters (now ${field.value.length}).`;
            }
            if (v.tooLong) {
                return `Use at most ${field.maxLength} characters.`;
            }
            if (v.patternMismatch) {
                return (
                    field.title || "That does not match the expected format."
                );
            }
            return field.validationMessage || "Please check this field.";
        }

        showError(field, text) {
            const box = field.closest(".col-sm-9");
            const note = box && box.querySelector(".invalid-feedback");
            if (note) {
                note.textContent = text;
                note.classList.toggle("show", Boolean(text));
            }
            field.setAttribute("aria-invalid", text ? "true" : "false");
        }

        checkField(field) {
            if (field.name === "email") {
                const bad = field.value !== "" && !EMAIL_RE.test(field.value);
                field.setCustomValidity(
                    bad ? "Use a format like name@example.com." : "",
                );
            }
            const group =
                field.type === "radio"
                    ? qsa(`input[name="${field.name}"]`, this.form)
                    : [field];
            group.forEach((f) => f.classList.add("touched"));
            const ok = field.checkValidity();
            this.showError(field, ok ? "" : this.messageFor(field));
            return ok;
        }

        validateAll() {
            let firstBad = null;
            for (const field of this.form.elements) {
                const skip =
                    !field.willValidate ||
                    /^(submit|reset|button)$/.test(field.type);
                if (!skip && !this.checkField(field) && !firstBad) {
                    firstBad = field;
                }
            }
            if (firstBad) {
                firstBad.focus();
            }
            return !firstBad;
        }

        /* ----- small live helpers ----- */
        updateCounter() {
            const area = this.field("message");
            document.getElementById("fbCount").textContent =
                `${area.value.length} / ${area.maxLength}`;
        }

        updateRating() {
            document.getElementById("fbRatingOut").value =
                `${this.field("rating").value} / 5`;
        }

        syncSubmit() {
            document.getElementById("fbSubmit").disabled =
                !this.field("consent").checked;
        }

        /* ----- images: FileReader previews, max 3 files of 2 MB ----- */
        async handleFiles(input) {
            const run = ++this.fileRun;
            const box = document.getElementById("fbPreviews");
            const picked = [...input.files];
            const found = [];
            const thumbs = [];
            let problem =
                picked.length > MAX_SHOTS
                    ? `Choose at most ${MAX_SHOTS} images.`
                    : "";

            for (const file of picked.slice(0, MAX_SHOTS)) {
                if (!file.type.startsWith("image/")) {
                    problem = `${file.name} is not an image.`;
                    continue;
                }
                if (file.size > MAX_SHOT_BYTES) {
                    problem = `${file.name} is bigger than 2 MB.`;
                    continue;
                }
                const url = await readAsDataURL(file);
                if (run !== this.fileRun) {
                    return; /* the visitor chose other files meanwhile */
                }
                const fig = el("figure", "fb-thumb");
                const img = el("img");
                img.src = url;
                img.alt = `Preview of ${file.name}`;
                fig.append(img, el("figcaption", "", file.name));
                thumbs.push(fig);
                found.push({ name: file.name, size: file.size });
            }
            this.shots = found;
            box.replaceChildren(...thumbs);
            input.setCustomValidity(problem);
            this.showError(input, problem);
        }

        /* ----- the note ----- */
        buildEntry() {
            const value = (name) => this.field(name).value.trim();
            return {
                id: Date.now().toString(36),
                date: new Date().toISOString(),
                name: value("name"),
                email: value("email"),
                phone: value("phone"),
                browser: value("browser"),
                topic: this.field("topic").value,
                parts: qsa('input[name="parts"]:checked', this.form).map(
                    (box) => box.value,
                ),
                source: value("source"),
                rating: Number(this.field("rating").value),
                message: value("message"),
                images: this.shots,
            };
        }

        onSubmit(e) {
            e.preventDefault();
            if (!this.validateAll()) {
                toast("Please fix the marked fields.", "warn");
                return;
            }
            const entry = this.buildEntry();
            const saved = FeedbackBox.store([entry, ...FeedbackBox.load()]);
            this.last = entry;
            this.form.hidden = true;
            const thanks = document.getElementById("fbThanks");
            thanks.hidden = false;
            thanks.scrollIntoView({ behavior: "smooth", block: "center" });
            toast(
                saved
                    ? "Thank you! Your note was saved."
                    : "Your browser blocked saving, but you can still download the note.",
                saved ? "ok" : "warn",
            );
            this.renderSaved();
        }

        download() {
            if (this.last) {
                downloadText(
                    JSON.stringify(this.last, null, 2),
                    `codelens-feedback-${this.last.id}.json`,
                );
            }
        }

        mail() {
            if (!this.last) {
                return;
            }
            const subject = encodeURIComponent(
                `CodeLens feedback: ${this.last.topic}`,
            );
            const body = encodeURIComponent(JSON.stringify(this.last, null, 2));
            window.location.href = `${this.form.getAttribute("action")}?subject=${subject}&body=${body}`;
        }

        afterReset() {
            qsa(".touched", this.form).forEach((f) =>
                f.classList.remove("touched"),
            );
            qsa(".invalid-feedback", this.form).forEach((n) => {
                n.textContent = "";
                n.classList.remove("show");
            });
            /* reset does not clear custom errors, so do it here */
            this.field("email").setCustomValidity("");
            this.field("shots").setCustomValidity("");
            document.getElementById("fbPreviews").replaceChildren();
            this.shots = [];
            this.fileRun++;
            this.updateCounter();
            this.updateRating();
            this.syncSubmit();
            this.form.hidden = false;
            document.getElementById("fbThanks").hidden = true;
        }

        /* ----- the saved list ----- */
        renderSaved() {
            const list = FeedbackBox.load();
            const items = list.map((item) => {
                const li = el("li", "fb-note glass");
                const head = el("div", "d-flex justify-content-between gap-2");
                head.append(
                    el(
                        "strong",
                        "",
                        `${item.topic || "Note"} · ${item.rating}/5 · ${timeAgo(Date.parse(item.date))}`,
                    ),
                );
                const del = el("button", "btn btn-ghost btn-sm", "Delete");
                del.type = "button";
                del.dataset.del = item.id;
                head.append(del);
                li.append(
                    head,
                    el("p", "mb-0 mt-1", item.message),
                    el("small", "cl-muted", `${item.name} · ${item.email}`),
                );
                return li;
            });
            document.getElementById("fbSaved").replaceChildren(...items);
            document.getElementById("fbSavedCount").textContent = String(
                list.length,
            );
            document.getElementById("fbSavedEmpty").hidden = list.length > 0;
            document.getElementById("fbClearAll").disabled = list.length === 0;
        }

        removeOne(id) {
            const list = FeedbackBox.load();
            const index = list.findIndex((item) => item.id === id);
            if (index === -1) {
                return;
            }
            const [gone] = list.splice(index, 1);
            FeedbackBox.store(list);
            this.renderSaved();
            toast("Note deleted.", "warn", {
                label: "Undo",
                onClick: () => {
                    const again = FeedbackBox.load();
                    again.splice(index, 0, gone);
                    FeedbackBox.store(again);
                    this.renderSaved();
                },
            });
        }

        async removeAll() {
            const answer = await showDialog({
                title: "Delete all notes?",
                body: "Every saved note on this device will be removed. This cannot be undone.",
                buttons: [
                    { label: "Cancel", value: false },
                    { label: "Delete all", value: true, kind: "danger" },
                ],
            });
            if (answer) {
                FeedbackBox.store([]);
                this.renderSaved();
                toast("All notes deleted.", "warn");
            }
        }

        /* ----- wire up the events ----- */
        bind() {
            const form = this.form;
            form.addEventListener("input", (e) => {
                const field = e.target;
                if (field.id === "fbMessage") {
                    this.updateCounter();
                }
                if (field.id === "fbRating") {
                    this.updateRating();
                }
                if (field.classList.contains("touched")) {
                    this.checkField(field);
                }
            });
            form.addEventListener("change", (e) => {
                const field = e.target;
                if (field.id === "fbConsent") {
                    this.syncSubmit();
                }
                if (field.id === "fbFiles") {
                    this.handleFiles(field);
                } else if (field.willValidate) {
                    this.checkField(field);
                }
            });
            form.addEventListener("focusout", (e) => {
                const field = e.target;
                if (
                    field.willValidate &&
                    field.type !== "file" &&
                    field.value !== ""
                ) {
                    this.checkField(field);
                }
            });
            form.addEventListener("submit", (e) => this.onSubmit(e));
            form.addEventListener("reset", () =>
                setTimeout(() => this.afterReset(), 0),
            );

            $("#fbDownload").on("click", () => this.download());
            $("#fbMail").on("click", () => this.mail());
            $("#fbAnother").on("click", () => form.reset());
            $("#fbClearAll").on("click", () => this.removeAll());
            $("#fbSaved").on("click", "[data-del]", (e) => {
                this.removeOne(e.currentTarget.dataset.del);
            });
        }
    }

    /* ==========================================================
     HELP PAGE
     ========================================================== */
    function initHelp() {
        const feedback = new FeedbackBox(
            document.getElementById("feedbackForm"),
        );

        $("#faqOpen").on("click", () =>
            $("#faqList details").prop("open", true),
        );
        $("#faqClose").on("click", () =>
            $("#faqList details").prop("open", false),
        );

        $("#demoFull").on("click", () => {
            const frame = document.getElementById("demoFrame");
            if (frame.requestFullscreen) {
                frame.requestFullscreen().catch(() => {
                    toast("Your browser blocked full screen.", "warn");
                });
            }
        });
        return feedback;
    }

    /* ==========================================================
     START
     ========================================================== */
    $(function () {
        initTheme();
        initTyping();
        if (document.getElementById("editorApp")) {
            initEditor();
        }
        if (document.getElementById("historyApp")) {
            initHistory();
        }
        if (document.getElementById("rulesApp")) {
            initRules();
            initPageMenu();
            initJsonTry();
            initUnitMap();
            $("#printBtn").on("click", () => window.print());
        }
        if (document.getElementById("helpApp")) {
            initHelp();
        }
    });
})(jQuery);
