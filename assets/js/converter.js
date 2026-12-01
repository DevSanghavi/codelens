/* ==========================================================
   CodeLens — converter.js
   Converts code between formats, entirely in the browser.

     React JSX  ->  HTML  or  PUG
     HTML       ->  PUG   or  React JSX
     PUG        ->  HTML  or  React JSX
     JSON       <->  JavaScript object

   How it works: every input (JSX, HTML or PUG) is first read into
   ONE common tree of nodes. The tree is then written out in the
   format you asked for. So 3 readers + 3 writers = 6 conversions.

   Units used here:
     Unit 2  regular expressions, strings, arrays, objects, functions, loops, try/catch
     Unit 3  the tree of nodes works like the DOM (elements, attributes, text, children)
     Unit 5  JSON.parse(), and our own JSON printer

   Public API (global object CodeConverter):
     CodeConverter.convert(mode, code, options) -> result
     CodeConverter.MODES                        -> list of conversions
     CodeConverter.suggestMode(code)            -> a good default mode id
     CodeConverter.samples                      -> example input for every mode
   ========================================================== */
(function (global) {
    "use strict";

    /* ---------- lookup tables ---------- */

    var VOID = [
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
    var RAW_TEXT = ["script", "style"]; /* content is not HTML */
    var PRESERVE = ["pre", "textarea"]; /* whitespace matters */
    var INLINE = [
        "a",
        "abbr",
        "b",
        "bdi",
        "bdo",
        "br",
        "cite",
        "code",
        "data",
        "dfn",
        "em",
        "i",
        "img",
        "input",
        "kbd",
        "label",
        "mark",
        "q",
        "s",
        "samp",
        "small",
        "span",
        "strong",
        "sub",
        "sup",
        "time",
        "u",
        "var",
        "wbr",
        "del",
        "ins",
    ];
    var BLOCK_CLOSES_P = [
        "address",
        "article",
        "aside",
        "blockquote",
        "div",
        "dl",
        "fieldset",
        "footer",
        "form",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "table",
        "ul",
    ];
    var IMPLIED_CLOSE = {
        li: ["li"],
        dt: ["dt", "dd"],
        dd: ["dt", "dd"],
        tr: ["td", "th", "tr"],
        td: ["td", "th"],
        th: ["td", "th"],
        thead: ["tbody", "tfoot", "thead"],
        tbody: ["tbody", "tfoot", "thead"],
        tfoot: ["tbody", "tfoot", "thead"],
        option: ["option"],
    };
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
    var UNITLESS = {
        lineHeight: 1,
        opacity: 1,
        zIndex: 1,
        flex: 1,
        flexGrow: 1,
        flexShrink: 1,
        fontWeight: 1,
        order: 1,
        zoom: 1,
        columns: 1,
        tabSize: 1,
        orphans: 1,
        widows: 1,
        aspectRatio: 1,
        gridColumn: 1,
        gridRow: 1,
        scale: 1,
    };

    /* HTML attribute name -> JSX attribute name */
    var HTML_TO_JSX = {
        class: "className",
        for: "htmlFor",
        tabindex: "tabIndex",
        maxlength: "maxLength",
        minlength: "minLength",
        readonly: "readOnly",
        colspan: "colSpan",
        rowspan: "rowSpan",
        autocomplete: "autoComplete",
        autofocus: "autoFocus",
        autoplay: "autoPlay",
        charset: "charSet",
        contenteditable: "contentEditable",
        crossorigin: "crossOrigin",
        enctype: "encType",
        frameborder: "frameBorder",
        srcset: "srcSet",
        datetime: "dateTime",
        novalidate: "noValidate",
        spellcheck: "spellCheck",
        allowfullscreen: "allowFullScreen",
        cellpadding: "cellPadding",
        cellspacing: "cellSpacing",
        usemap: "useMap",
        accesskey: "accessKey",
        formaction: "formAction",
        hreflang: "hrefLang",
        inputmode: "inputMode",
        srcdoc: "srcDoc",
        srclang: "srcLang",
        playsinline: "playsInline",
        "http-equiv": "httpEquiv",
        "accept-charset": "acceptCharset",
        "xlink:href": "xlinkHref",
        "xml:lang": "xmlLang",
    };
    var JSX_TO_HTML = {};
    Object.keys(HTML_TO_JSX).forEach(function (k) {
        JSX_TO_HTML[HTML_TO_JSX[k]] = k;
    });
    var SVG_PREFIX =
        "stroke|fill|clip|font|text|stop|flood|lighting|marker|color|shape|pointer|dominant|alignment|baseline|letter|word|writing|vector|paint|image|glyph|unicode|rendering|enable";
    var SVG_KEBAB = new RegExp("^(" + SVG_PREFIX + ")-[a-z]");
    var SVG_CAMEL = new RegExp("^(" + SVG_PREFIX + ")[A-Z]");

    var EVENT_NAMES = {
        onclick: "onClick",
        ondblclick: "onDoubleClick",
        onchange: "onChange",
        oninput: "onInput",
        onsubmit: "onSubmit",
        onkeydown: "onKeyDown",
        onkeyup: "onKeyUp",
        onkeypress: "onKeyPress",
        onfocus: "onFocus",
        onblur: "onBlur",
        onmouseover: "onMouseOver",
        onmouseout: "onMouseOut",
        onmouseenter: "onMouseEnter",
        onmouseleave: "onMouseLeave",
        onmousedown: "onMouseDown",
        onmouseup: "onMouseUp",
        onload: "onLoad",
        onerror: "onError",
        onscroll: "onScroll",
        onreset: "onReset",
        oncontextmenu: "onContextMenu",
    };

    var OMIT = { omit: true };

    /* ---------- small helpers ---------- */

    function ConvertError(message, line, col) {
        this.name = "ConvertError";
        this.message = message;
        this.line = line || null;
        this.col = col || null;
    }
    ConvertError.prototype = Object.create(Error.prototype);

    function lineAt(src, index) {
        var n = 1;
        for (var i = 0; i < index && i < src.length; i++) {
            if (src.charAt(i) === "\n") {
                n++;
            }
        }
        return n;
    }

    /* a fast version of lineAt(): build the table once, then look up in O(log n) */
    function lineIndex(src) {
        var starts = [0];
        for (var i = 0; i < src.length; i++) {
            if (src.charCodeAt(i) === 10) {
                starts.push(i + 1);
            }
        }
        return function (index) {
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
            return low + 1;
        };
    }

    function lower(s) {
        return String(s).toLowerCase();
    }
    function repeat(str, times) {
        return new Array(Math.max(0, times) + 1).join(str);
    }

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
    }
    function escapeAttr(s) {
        return escapeHtml(s).replace(/"/g, "&quot;");
    }
    function decodeEntities(s) {
        return String(s).replace(
            /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
            function (all, code) {
                if (code.charAt(0) === "#") {
                    var num =
                        code.charAt(1).toLowerCase() === "x"
                            ? parseInt(code.slice(2), 16)
                            : parseInt(code.slice(1), 10);
                    return String.fromCharCode(num);
                }
                return {
                    amp: "&",
                    lt: "<",
                    gt: ">",
                    quot: '"',
                    apos: "'",
                    nbsp: "\u00a0",
                }[code];
            },
        );
    }

    /* a {{placeholder}} marks something dynamic that cannot be evaluated */
    var PLACEHOLDER = /\{\{([\s\S]+?)\}\}/g;
    function placeholder(expr) {
        return "{{" + expr.replace(/\s+/g, " ").trim() + "}}";
    }

    function skipString(s, i) {
        var q = s.charAt(i);
        i++;
        while (i < s.length) {
            var c = s.charAt(i);
            if (c === "\\") {
                i += 2;
                continue;
            }
            if (c === q) {
                return i + 1;
            }
            if (c === "\n") {
                return i + 1;
            }
            i++;
        }
        return s.length;
    }

    function skipTemplate(s, i) {
        i++;
        while (i < s.length) {
            var c = s.charAt(i);
            if (c === "\\") {
                i += 2;
                continue;
            }
            if (c === "`") {
                return i + 1;
            }
            if (c === "$" && s.charAt(i + 1) === "{") {
                var depth = 1;
                i += 2;
                while (i < s.length && depth > 0) {
                    var d = s.charAt(i);
                    if (d === "'" || d === '"') {
                        i = skipString(s, i);
                        continue;
                    }
                    if (d === "`") {
                        i = skipTemplate(s, i);
                        continue;
                    }
                    if (d === "{") {
                        depth++;
                    } else if (d === "}") {
                        depth--;
                    }
                    i++;
                }
                continue;
            }
            i++;
        }
        return s.length;
    }

    /* turns a JS string literal such as 'it\'s' into its real text */
    function unquoteJs(lit) {
        var body = lit.slice(1, -1),
            out = "";
        for (var i = 0; i < body.length; i++) {
            var c = body.charAt(i);
            if (c !== "\\") {
                out += c;
                continue;
            }
            var n = body.charAt(++i);
            if (n === "n") {
                out += "\n";
            } else if (n === "t") {
                out += "\t";
            } else if (n === "r") {
                out += "\r";
            } else if (
                n === "u" &&
                /^[0-9a-fA-F]{4}$/.test(body.substr(i + 1, 4))
            ) {
                out += String.fromCharCode(parseInt(body.substr(i + 1, 4), 16));
                i += 4;
            } else if (
                n === "x" &&
                /^[0-9a-fA-F]{2}$/.test(body.substr(i + 1, 2))
            ) {
                out += String.fromCharCode(parseInt(body.substr(i + 1, 2), 16));
                i += 2;
            } else if (n === "\n") {
                /* line continuation */
            } else {
                out += n;
            }
        }
        return out;
    }

    function isStringLiteral(t) {
        var c = t.charAt(0);
        return (
            (c === '"' || c === "'") &&
            skipString(t, 0) === t.length &&
            t.charAt(t.length - 1) === c &&
            t.length >= 2
        );
    }
    function isTemplateLiteral(t) {
        return (
            t.charAt(0) === "`" &&
            skipTemplate(t, 0) === t.length &&
            t.charAt(t.length - 1) === "`"
        );
    }

    /* template literal -> text, with ${x} turned into {{x}} */
    function templateToText(t) {
        var body = t.slice(1, -1),
            out = "",
            i = 0;
        while (i < body.length) {
            var c = body.charAt(i);
            if (c === "\\") {
                out += unquoteJs("'" + body.substr(i, 2) + "'");
                i += 2;
                continue;
            }
            if (c === "$" && body.charAt(i + 1) === "{") {
                var depth = 1,
                    j = i + 2;
                while (j < body.length && depth > 0) {
                    if (body.charAt(j) === "{") {
                        depth++;
                    } else if (body.charAt(j) === "}") {
                        depth--;
                    }
                    j++;
                }
                out += placeholder(body.slice(i + 2, j - 1));
                i = j;
                continue;
            }
            out += c;
            i++;
        }
        return out;
    }

    /* ----------------------------------------------------------
     Node shapes (like the DOM, Unit 3):
       { type: "element", tag, attrs: [{name, value}], children, line }
       { type: "text", text }       { type: "comment", text }
       { type: "doctype", text }
     attr.value is a string, or null for a yes/no attribute.
     ---------------------------------------------------------- */

    function normalize(nodes) {
        var out = [];
        nodes.forEach(function (node) {
            if (node.type === "element") {
                node.children = normalize(node.children);
            }
            var prev = out[out.length - 1];
            if (
                node.type === "text" &&
                !node.raw &&
                prev &&
                prev.type === "text" &&
                !prev.raw
            ) {
                prev.text += node.text;
            } else if (node.type === "text" && node.text === "") {
                return;
            } else {
                out.push(node);
            }
        });
        return out;
    }

    function countElements(nodes) {
        var n = 0;
        nodes.forEach(function (node) {
            if (node.type === "element") {
                n += 1 + countElements(node.children);
            }
        });
        return n;
    }

    function isWs(node) {
        return node.type === "text" && !/\S/.test(node.text);
    }
    function hasContent(kids) {
        return kids.some(function (k) {
            return !isWs(k);
        });
    }

    function inlineOnly(kids) {
        for (var i = 0; i < kids.length; i++) {
            var k = kids[i];
            if (k.type === "text") {
                continue;
            }
            if (k.type !== "element") {
                return false;
            }
            if (INLINE.indexOf(lower(k.tag)) === -1) {
                return false;
            }
            if (!inlineOnly(k.children)) {
                return false;
            }
        }
        return true;
    }

    function blockKids(kids) {
        var out = [];
        kids.forEach(function (k) {
            if (k.type === "text") {
                if (k.raw) {
                    out.push(k);
                    return;
                }
                var t = k.text.trim();
                if (t) {
                    out.push({ type: "text", text: t });
                }
            } else {
                out.push(k);
            }
        });
        return out;
    }

    function dedent(text) {
        var lines = text.replace(/\t/g, "  ").split("\n");
        while (lines.length && !lines[0].trim()) {
            lines.shift();
        }
        while (lines.length && !lines[lines.length - 1].trim()) {
            lines.pop();
        }
        var min = Infinity;
        lines.forEach(function (l) {
            if (l.trim()) {
                min = Math.min(min, /^ */.exec(l)[0].length);
            }
        });
        if (min === Infinity) {
            min = 0;
        }
        return lines.map(function (l) {
            return l.slice(min).replace(/\s+$/, "");
        });
    }

    /* ==========================================================
     READER 1: HTML  ->  tree
     ========================================================== */
    function parseHtmlAttrs(str) {
        var attrs = [],
            re =
                /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
            m;
        while ((m = re.exec(str)) !== null) {
            var value =
                m[2] !== undefined
                    ? m[2]
                    : m[3] !== undefined
                      ? m[3]
                      : m[4] !== undefined
                        ? m[4]
                        : null;
            attrs.push({ name: m[1], value: value });
        }
        return attrs;
    }

    function parseHtml(src, warn) {
        var root = { type: "root", children: [] };
        var stack = [root],
            i = 0,
            n = src.length;
        var lineOf = lineIndex(src);
        var openRe = /<([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/y;
        var closeRe = /<\/([A-Za-z][\w:-]*)\s*>/y;

        function top() {
            return stack[stack.length - 1];
        }
        function inPre() {
            for (var k = stack.length - 1; k > 0; k--) {
                if (PRESERVE.indexOf(lower(stack[k].tag)) !== -1) {
                    return true;
                }
            }
            return false;
        }
        function pushText(t) {
            if (!t) {
                return;
            }
            top().children.push({
                type: "text",
                text: inPre() ? t : t.replace(/\s+/g, " "),
            });
        }
        function closeImplied(name) {
            while (stack.length > 1) {
                var cur = lower(top().tag);
                var list = IMPLIED_CLOSE[name];
                if (list && list.indexOf(cur) !== -1) {
                    stack.pop();
                } else if (cur === "p" && BLOCK_CLOSES_P.indexOf(name) !== -1) {
                    stack.pop();
                } else {
                    break;
                }
            }
        }

        while (i < n) {
            if (src.charAt(i) !== "<") {
                var j = src.indexOf("<", i);
                if (j < 0) {
                    j = n;
                }
                pushText(src.slice(i, j));
                i = j;
                continue;
            }
            if (src.startsWith("<!--", i)) {
                var endC = src.indexOf("-->", i + 4);
                if (endC < 0) {
                    endC = n;
                }
                top().children.push({
                    type: "comment",
                    text: src.slice(i + 4, endC).trim(),
                });
                i = endC + 3;
                continue;
            }
            if (/^<!doctype/i.test(src.substr(i, 9))) {
                var endD = src.indexOf(">", i);
                if (endD < 0) {
                    endD = n;
                }
                top().children.push({
                    type: "doctype",
                    text: src.slice(i + 9, endD).trim() || "html",
                });
                i = endD + 1;
                continue;
            }
            if (src.charAt(i + 1) === "/") {
                closeRe.lastIndex = i;
                var cm = closeRe.exec(src);
                if (cm) {
                    var cname = lower(cm[1]),
                        k = stack.length - 1;
                    while (k > 0 && lower(stack[k].tag) !== cname) {
                        k--;
                    }
                    if (k > 0) {
                        stack.length = k;
                    } else {
                        warn(
                            "Found </" +
                                cm[1] +
                                "> with no matching opening tag. It was ignored.",
                            lineOf(i),
                            "warn",
                        );
                    }
                    i += cm[0].length;
                    continue;
                }
                pushText("<");
                i++;
                continue;
            }
            openRe.lastIndex = i;
            var om = openRe.exec(src);
            if (!om) {
                pushText("<");
                i++;
                continue;
            }

            var name = om[1],
                attrStr = om[2],
                selfClosing = false;
            if (/\/\s*$/.test(attrStr)) {
                selfClosing = true;
                attrStr = attrStr.replace(/\/\s*$/, "");
            }
            var lname = lower(name);
            closeImplied(lname);

            var node = {
                type: "element",
                tag: name,
                attrs: parseHtmlAttrs(attrStr),
                children: [],
                line: lineOf(i),
            };
            top().children.push(node);
            i += om[0].length;

            if (VOID.indexOf(lname) !== -1 || selfClosing) {
                continue;
            }
            if (RAW_TEXT.indexOf(lname) !== -1) {
                var endRaw = lower(src).indexOf("</" + lname, i);
                if (endRaw < 0) {
                    endRaw = n;
                }
                var raw = src.slice(i, endRaw);
                if (raw.trim()) {
                    node.children.push({ type: "text", text: raw, raw: true });
                }
                var closeAt = src.indexOf(">", endRaw);
                i = closeAt < 0 ? n : closeAt + 1;
                continue;
            }
            stack.push(node);
        }

        var open = stack.slice(1).filter(function (nd) {
            return OPTIONAL_END.indexOf(lower(nd.tag)) === -1;
        });
        if (open.length) {
            warn(
                "<" +
                    open[open.length - 1].tag +
                    "> was never closed. It was closed automatically.",
                open[open.length - 1].line,
                "warn",
            );
        }
        return normalize(root.children);
    }

    /* ==========================================================
     READER 2: JSX  ->  tree
     ========================================================== */
    function kebab(name) {
        return name.replace(/[A-Z]/g, function (c) {
            return "-" + c.toLowerCase();
        });
    }

    function styleObjectToCss(expr) {
        var body = expr.trim();
        if (body.charAt(0) !== "{" || body.charAt(body.length - 1) !== "}") {
            return null;
        }
        body = body.slice(1, -1);
        var parts = [],
            depth = 0,
            start = 0,
            i;
        for (i = 0; i < body.length; i++) {
            var c = body.charAt(i);
            if (c === "'" || c === '"') {
                i = skipString(body, i) - 1;
            } else if (c === "`") {
                i = skipTemplate(body, i) - 1;
            } else if (c === "(" || c === "[" || c === "{") {
                depth++;
            } else if (c === ")" || c === "]" || c === "}") {
                depth--;
            } else if (c === "," && depth === 0) {
                parts.push(body.slice(start, i));
                start = i + 1;
            }
        }
        parts.push(body.slice(start));

        var decls = [];
        for (var p = 0; p < parts.length; p++) {
            var part = parts[p].trim();
            if (!part) {
                continue;
            }
            var colon = part.indexOf(":");
            if (colon < 0) {
                return null;
            }
            var key = part
                .slice(0, colon)
                .trim()
                .replace(/^["']|["']$/g, "");
            var val = part.slice(colon + 1).trim();
            var cssKey = /^(Webkit|Moz|ms|O)[A-Z]/.test(key)
                ? "-" + kebab(key).replace(/^-/, "")
                : kebab(key);
            if (key.indexOf("-") !== -1) {
                cssKey = key;
            }
            var cssVal;
            if (isStringLiteral(val)) {
                cssVal = unquoteJs(val);
            } else if (/^-?\d+(\.\d+)?$/.test(val)) {
                cssVal = UNITLESS[key] || Number(val) === 0 ? val : val + "px";
            } else if (isTemplateLiteral(val)) {
                cssVal = templateToText(val);
            } else {
                cssVal = placeholder(val);
            }
            decls.push(cssKey + ": " + cssVal);
        }
        return decls.join("; ");
    }

    function JsxParser(src, warn) {
        this.src = src;
        this.i = 0;
        this.warn = warn;
        this.components = {};
        this.lineOf = lineIndex(src);
    }

    JsxParser.prototype.line = function (i) {
        return this.lineOf(i === undefined ? this.i : i);
    };

    JsxParser.prototype.skipWs = function () {
        while (this.i < this.src.length && /\s/.test(this.src.charAt(this.i))) {
            this.i++;
        }
    };

    JsxParser.prototype.readBalanced = function () {
        var s = this.src,
            i = this.i + 1,
            depth = 1;
        while (i < s.length) {
            var c = s.charAt(i);
            if (c === "'" || c === '"') {
                i = skipString(s, i);
                continue;
            }
            if (c === "`") {
                i = skipTemplate(s, i);
                continue;
            }
            if (c === "/" && s.charAt(i + 1) === "/") {
                var nl = s.indexOf("\n", i);
                i = nl < 0 ? s.length : nl;
                continue;
            }
            if (c === "/" && s.charAt(i + 1) === "*") {
                var e = s.indexOf("*/", i + 2);
                i = e < 0 ? s.length : e + 2;
                continue;
            }
            if (c === "{") {
                depth++;
            } else if (c === "}") {
                depth--;
                if (depth === 0) {
                    var r = { start: this.i + 1, end: i };
                    this.i = i + 1;
                    return r;
                }
            }
            i++;
        }
        throw new ConvertError(
            "This { is never closed with }.",
            this.line(this.i),
        );
    };

    /* React's own rules for cleaning up the whitespace in JSX text */
    function cleanJsxText(text) {
        var lines = text.split("\n"),
            lastNonEmpty = -1,
            out = "";
        lines.forEach(function (line, idx) {
            if (/[^ \t]/.test(line)) {
                lastNonEmpty = idx;
            }
        });
        lines.forEach(function (line, idx) {
            var t = line.replace(/\t/g, " ");
            if (idx !== 0) {
                t = t.replace(/^ +/, "");
            }
            if (idx !== lines.length - 1) {
                t = t.replace(/ +$/, "");
            }
            if (t) {
                if (idx !== lastNonEmpty) {
                    t += " ";
                }
                out += t;
            }
        });
        return out;
    }

    JsxParser.prototype.parseChildren = function () {
        var s = this.src,
            nodes = [],
            textStart = this.i,
            self = this;

        function flush(end) {
            if (end > textStart) {
                var t = cleanJsxText(s.slice(textStart, end));
                if (t) {
                    nodes.push({ type: "text", text: t });
                }
            }
        }

        while (this.i < s.length) {
            var c = s.charAt(this.i);
            if (c === "<") {
                flush(this.i);
                if (s.charAt(this.i + 1) === "/") {
                    return nodes;
                }
                if (s.startsWith("<!--", this.i)) {
                    var end = s.indexOf("-->", this.i);
                    if (end < 0) {
                        end = s.length;
                    }
                    nodes.push({
                        type: "comment",
                        text: s.slice(this.i + 4, end).trim(),
                    });
                    this.i = end + 3;
                } else {
                    nodes = nodes.concat(this.parseElement());
                }
                textStart = this.i;
            } else if (c === "{") {
                flush(this.i);
                var r = this.readBalanced();
                this.exprChildren(s.slice(r.start, r.end), r.start, nodes);
                textStart = this.i;
            } else {
                this.i++;
            }
        }
        flush(this.i);
        return nodes;
    };

    JsxParser.prototype.expectClose = function (name) {
        var re = /<\/\s*([\w.:-]*)\s*>/y;
        re.lastIndex = this.i;
        var m = re.exec(this.src);
        if (!m) {
            throw new ConvertError(
                "Expected </" + name + "> but the code ends here.",
                this.line(Math.min(this.i, this.src.length - 1)),
            );
        }
        if (m[1] !== name) {
            throw new ConvertError(
                "Expected </" + name + "> but found </" + m[1] + ">.",
                this.line(),
            );
        }
        this.i += m[0].length;
    };

    JsxParser.prototype.parseElement = function () {
        var s = this.src,
            startLine = this.line();
        this.i++; /* the "<" */

        if (s.charAt(this.i) === ">") {
            /* <> fragment </> */
            this.i++;
            var inner = this.parseChildren();
            this.expectClose("");
            return inner;
        }

        var re = /[A-Za-z][\w.:-]*/y;
        re.lastIndex = this.i;
        var nm = re.exec(s);
        if (!nm) {
            throw new ConvertError("Expected a tag name after <.", startLine);
        }
        var name = nm[0];
        this.i += name.length;

        var attrs = [],
            selfClosing = false;
        for (;;) {
            this.skipWs();
            if (this.i >= s.length) {
                throw new ConvertError(
                    "The tag <" + name + "> is never closed with >.",
                    startLine,
                );
            }
            var c = s.charAt(this.i);
            if (c === "/" && s.charAt(this.i + 1) === ">") {
                selfClosing = true;
                this.i += 2;
                break;
            }
            if (c === ">") {
                this.i++;
                break;
            }
            if (c === "{") {
                this.readBalanced();
                this.warn(
                    "A spread like {...props} on <" + name + "> was ignored.",
                    this.line(),
                    "warn",
                );
                continue;
            }
            var an = /[^\s=\/>{}"']+/y;
            an.lastIndex = this.i;
            var am = an.exec(s);
            if (!am) {
                throw new ConvertError(
                    'Unexpected "' + c + '" inside <' + name + ">.",
                    this.line(),
                );
            }
            this.i += am[0].length;
            var attr = { name: am[0] };
            this.skipWs();
            if (s.charAt(this.i) === "=") {
                this.i++;
                this.skipWs();
                var q = s.charAt(this.i);
                if (q === '"' || q === "'") {
                    var close = s.indexOf(q, this.i + 1);
                    if (close < 0) {
                        throw new ConvertError(
                            "A quote in <" + name + "> is never closed.",
                            this.line(),
                        );
                    }
                    attr.str = s.slice(this.i + 1, close);
                    this.i = close + 1;
                } else if (q === "{") {
                    var r = this.readBalanced();
                    attr.expr = s.slice(r.start, r.end);
                } else {
                    throw new ConvertError(
                        "The value of " + am[0] + " must be in quotes or { }.",
                        this.line(),
                    );
                }
            }
            attrs.push(attr);
        }

        var children = [];
        if (!selfClosing) {
            children = this.parseChildren();
            this.expectClose(name);
        }
        return this.makeElement(name, attrs, children, startLine);
    };

    JsxParser.prototype.makeElement = function (name, attrs, children, line) {
        if (name === "Fragment" || name === "React.Fragment") {
            return children;
        }

        var node = {
            type: "element",
            tag: name,
            attrs: [],
            children: children,
            line: line,
        };
        if (/^[A-Z]/.test(name) || name.indexOf(".") !== -1) {
            if (!this.components[name]) {
                this.components[name] = true;
                this.warn(
                    "<" +
                        name +
                        '> is a React component, so it cannot be expanded. It became a <div data-component="' +
                        name +
                        '">.',
                    line,
                    "warn",
                );
            }
            node.tag = "div";
            node.attrs.push({ name: "data-component", value: name });
            return [node];
        }

        for (var k = 0; k < attrs.length; k++) {
            var a = this.attrToHtml(attrs[k], name, line);
            if (a) {
                node.attrs.push(a);
            }
        }
        if (name === "textarea") {
            /* a textarea keeps its value as text */
            node.attrs = node.attrs.filter(function (at) {
                if (at.name === "value" && at.value !== null) {
                    node.children.unshift({ type: "text", text: at.value });
                    return false;
                }
                return true;
            });
        }
        return [node];
    };

    JsxParser.prototype.attrToHtml = function (attr, tag, line) {
        var name = attr.name;
        if (name === "key" || name === "ref") {
            return null;
        }
        if (name === "dangerouslySetInnerHTML") {
            this.warn(
                "dangerouslySetInnerHTML on <" + tag + "> was removed.",
                line,
                "warn",
            );
            return null;
        }
        if (/^on[A-Z]/.test(name)) {
            this.warn(
                "The event handler " +
                    name +
                    " on <" +
                    tag +
                    "> was removed. Plain HTML cannot run React functions.",
                line,
                "warn",
            );
            return null;
        }

        var htmlName = JSX_TO_HTML[name] || name;
        if (SVG_CAMEL.test(htmlName)) {
            htmlName = kebab(htmlName);
        }
        if (htmlName === "defaultValue") {
            htmlName = "value";
        }
        if (htmlName === "defaultChecked") {
            htmlName = "checked";
        }

        if (attr.expr === undefined) {
            return {
                name: htmlName,
                value: attr.str !== undefined ? attr.str : null,
            };
        }
        var value = this.evalAttr(htmlName, attr.expr.trim(), line);
        return value === OMIT ? null : { name: htmlName, value: value };
    };

    JsxParser.prototype.evalAttr = function (name, t, line) {
        var keep = /^(aria|data)-/.test(name);
        if (isStringLiteral(t)) {
            return escapeAttr(unquoteJs(t));
        }
        if (/^-?\d+(\.\d+)?$/.test(t)) {
            return t;
        }
        if (t === "true") {
            return keep ? "true" : null;
        }
        if (t === "false") {
            return keep ? "false" : OMIT;
        }
        if (t === "null" || t === "undefined") {
            return OMIT;
        }
        if (isTemplateLiteral(t)) {
            return escapeAttr(templateToText(t));
        }
        if (name === "style") {
            var css = styleObjectToCss(t);
            if (css !== null) {
                return css;
            }
        }
        this.dynamic = (this.dynamic || 0) + 1;
        return placeholder(t);
    };

    /* what to do with { ... } between tags */
    JsxParser.prototype.exprChildren = function (inner, absStart, nodes) {
        var t = inner.trim();
        if (!t) {
            return;
        }
        var line = this.line(absStart);

        if (/^\/\*[\s\S]*\*\/$/.test(t)) {
            nodes.push({ type: "comment", text: t.slice(2, -2).trim() });
            return;
        }
        if (/^\/\//.test(t)) {
            return;
        }
        if (isStringLiteral(t)) {
            nodes.push({ type: "text", text: escapeHtml(unquoteJs(t)) });
            return;
        }
        if (/^-?\d+(\.\d+)?$/.test(t)) {
            nodes.push({ type: "text", text: t });
            return;
        }
        if (isTemplateLiteral(t)) {
            nodes.push({
                type: "text",
                text: escapeHtml(templateToText(t)).replace(
                    /\{\{([\s\S]+?)\}\}/g,
                    "{{$1}}",
                ),
            });
            return;
        }
        if (/^(null|undefined|true|false)$/.test(t)) {
            return;
        }

        var jsxAt = inner.search(/<([A-Za-z]|>)/);
        if (jsxAt >= 0) {
            var saved = this.i,
                found = null;
            try {
                this.i = absStart + jsxAt;
                found = this.parseElement();
            } catch (err) {
                found = null;
            }
            this.i = saved;
            if (found && found.length) {
                var mapMatch = /^([\s\S]*?\.map)\s*\(/.exec(t);
                if (mapMatch) {
                    nodes.push({
                        type: "comment",
                        text:
                            "list: " +
                            mapMatch[1].replace(/\s+/g, " ") +
                            "(...)",
                    });
                    this.warn(
                        "A .map() list was shown once, as a sample item.",
                        line,
                        "info",
                    );
                } else if (/&&|\?/.test(t.slice(0, jsxAt))) {
                    nodes.push({
                        type: "comment",
                        text:
                            "conditional: " +
                            t
                                .slice(0, jsxAt)
                                .replace(/[?&|(\s]+$/, "")
                                .replace(/\s+/g, " "),
                    });
                    this.warn(
                        "A condition was shown as if it were true. The else-branch was skipped.",
                        line,
                        "info",
                    );
                } else {
                    this.warn("Markup inside { } was converted.", line, "info");
                }
                return void nodes.push.apply(nodes, found);
            }
        }

        this.dynamic = (this.dynamic || 0) + 1;
        nodes.push({ type: "text", text: placeholder(t) });
    };

    function findJsxStart(code) {
        if (/^\s*</.test(code)) {
            return code.indexOf("<");
        }
        var m = /\breturn\s*\(?\s*</.exec(code);
        if (m) {
            return m.index + m[0].length - 1;
        }
        m = /=>\s*\(?\s*</.exec(code);
        if (m) {
            return m.index + m[0].length - 1;
        }
        m = /<([A-Za-z]|>)/.exec(code);
        return m ? m.index : -1;
    }

    function parseJsx(code, warn) {
        var start = findJsxStart(code);
        if (start < 0) {
            throw new ConvertError(
                "No JSX found. Paste a component, or markup that starts with a tag like <div>.",
            );
        }
        var parser = new JsxParser(code, warn),
            nodes = [];
        parser.i = start;
        for (;;) {
            nodes = nodes.concat(parser.parseElement());
            parser.skipWs();
            if (
                !(
                    code.charAt(parser.i) === "<" &&
                    code.charAt(parser.i + 1) !== "/"
                )
            ) {
                break;
            }
        }
        if (code.slice(0, start).trim()) {
            warn(
                "Only the JSX markup was converted. The JavaScript around it (imports, state, functions) was ignored.",
                null,
                "info",
            );
        }
        if (parser.dynamic) {
            warn(
                parser.dynamic +
                    " dynamic value" +
                    (parser.dynamic === 1 ? "" : "s") +
                    " cannot be calculated here, so " +
                    (parser.dynamic === 1 ? "it was" : "they were") +
                    " kept as {{placeholders}}.",
                null,
                "info",
            );
        }
        return normalize(nodes);
    }

    /* ==========================================================
     READER 3: PUG  ->  tree
     ========================================================== */
    function findClose(str, open) {
        var pairs = { "(": ")", "[": "]", "{": "}" },
            close = pairs[str.charAt(open)],
            depth = 0;
        for (var i = open; i < str.length; i++) {
            var c = str.charAt(i);
            if (c === "'" || c === '"') {
                i = skipString(str, i) - 1;
                continue;
            }
            if (c === "`") {
                i = skipTemplate(str, i) - 1;
                continue;
            }
            if (c === str.charAt(open)) {
                depth++;
            } else if (c === close) {
                depth--;
                if (depth === 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    function readPugExpr(str, i) {
        var start = i,
            depth = 0;
        while (i < str.length) {
            var c = str.charAt(i);
            if (c === "'" || c === '"') {
                i = skipString(str, i);
                continue;
            }
            if (c === "`") {
                i = skipTemplate(str, i);
                continue;
            }
            if (c === "(" || c === "[" || c === "{") {
                depth++;
            } else if (c === ")" || c === "]" || c === "}") {
                depth--;
            } else if (depth === 0 && (/\s/.test(c) || c === ",")) {
                var j = i;
                while (j < str.length && /\s/.test(str.charAt(j))) {
                    j++;
                }
                if (str.charAt(j) === "+" && j > i) {
                    i = j + 1;
                    while (/\s/.test(str.charAt(i))) {
                        i++;
                    }
                    continue;
                }
                break;
            }
            i++;
        }
        return { text: str.slice(start, i).trim(), end: i };
    }

    function evalPugAttr(name, expr) {
        if (isStringLiteral(expr)) {
            return escapeAttrKeep(unquoteJs(expr));
        }
        if (expr === "true") {
            return null;
        }
        if (/^(false|null|undefined)$/.test(expr)) {
            return OMIT;
        }
        if (/^-?\d+(\.\d+)?$/.test(expr)) {
            return expr;
        }
        if (isTemplateLiteral(expr)) {
            return escapeAttrKeep(templateToText(expr));
        }
        return placeholder(expr);
    }

    /* escape a value but leave {{placeholders}} alone */
    function escapeAttrKeep(v) {
        var out = "",
            last = 0,
            m,
            re = /\{\{([\s\S]+?)\}\}/g;
        while ((m = re.exec(v)) !== null) {
            out += escapeAttr(v.slice(last, m.index)) + m[0];
            last = m.index + m[0].length;
        }
        return out + escapeAttr(v.slice(last));
    }

    function parseAttrList(str) {
        var attrs = [],
            i = 0,
            n = str.length;
        while (i < n) {
            while (i < n && /[\s,]/.test(str.charAt(i))) {
                i++;
            }
            if (i >= n) {
                break;
            }
            var name;
            var c = str.charAt(i);
            if (c === '"' || c === "'") {
                var e = skipString(str, i);
                name = unquoteJs(str.slice(i, e));
                i = e;
            } else {
                var m = /^[^\s=,!]+/.exec(str.slice(i));
                if (!m) {
                    i++;
                    continue;
                }
                name = m[0];
                i += name.length;
            }
            while (i < n && /\s/.test(str.charAt(i))) {
                i++;
            }
            var value = null;
            if (
                str.charAt(i) === "=" ||
                (str.charAt(i) === "!" && str.charAt(i + 1) === "=")
            ) {
                i += str.charAt(i) === "!" ? 2 : 1;
                while (i < n && /\s/.test(str.charAt(i))) {
                    i++;
                }
                var r = readPugExpr(str, i);
                i = r.end;
                value = evalPugAttr(name, r.text);
            }
            if (value !== OMIT) {
                attrs.push({ name: name, value: value });
            }
        }
        return attrs;
    }

    function parsePug(src, warn) {
        var lines = src.split("\n").map(function (text, idx) {
            return { text: text.replace(/\t/g, "  "), no: idx + 1 };
        });
        var pos = 0,
            root = { type: "root", children: [] },
            stack = [];

        function indentOf(s) {
            return /^ */.exec(s)[0].length;
        }

        /* lines that belong to a block (more indented than `ind`) */
        function takeBlock(ind) {
            var block = [];
            while (pos < lines.length) {
                var t = lines[pos].text;
                if (t.trim() && indentOf(t) <= ind) {
                    break;
                }
                block.push(t);
                pos++;
            }
            while (block.length && !block[block.length - 1].trim()) {
                block.pop();
            }
            var base = Infinity;
            block.forEach(function (l) {
                if (l.trim()) {
                    base = Math.min(base, indentOf(l));
                }
            });
            if (base === Infinity) {
                base = 0;
            }
            return block.map(function (l) {
                return l.slice(base);
            });
        }

        function matchBracket(text, open) {
            var depth = 0;
            for (var i = open; i < text.length; i++) {
                var c = text.charAt(i);
                if (c === "'" || c === '"') {
                    i = skipString(text, i) - 1;
                    continue;
                }
                if (c === "[") {
                    depth++;
                } else if (c === "]") {
                    depth--;
                    if (depth === 0) {
                        return i;
                    }
                }
            }
            return -1;
        }

        /* text with #{value} and #[tag text] inside */
        function inlineNodes(text, no) {
            var nodes = [],
                buf = "",
                i = 0;
            function flush() {
                if (buf) {
                    nodes.push({ type: "text", text: buf });
                    buf = "";
                }
            }
            while (i < text.length) {
                var c = text.charAt(i),
                    n1 = text.charAt(i + 1),
                    n2 = text.charAt(i + 2);
                if (
                    c === "\\" &&
                    (n1 === "#" || n1 === "!") &&
                    (n2 === "{" || n2 === "[")
                ) {
                    buf += n1 + n2;
                    i += 3;
                    continue;
                }
                if (c === "#" && n1 === "[") {
                    var j = matchBracket(text, i + 1);
                    if (j > 0) {
                        flush();
                        nodes.push(parseTagLine(text.slice(i + 2, j), no).node);
                        i = j + 1;
                        continue;
                    }
                }
                if ((c === "#" || c === "!") && n1 === "{") {
                    var k = text.indexOf("}", i + 2);
                    if (k > 0) {
                        buf += placeholder(text.slice(i + 2, k));
                        i = k + 1;
                        continue;
                    }
                }
                buf += c;
                i++;
            }
            flush();
            return nodes;
        }

        function parseTagLine(s, no) {
            var node = {
                type: "element",
                tag: "div",
                attrs: [],
                children: [],
                line: no,
            };
            var i = 0,
                id = null,
                classes = [],
                attrs = [],
                hasTag = false;
            var m = /^[A-Za-z_](?:[\w:-]*\w)?/.exec(s);
            if (m) {
                node.tag = m[0];
                hasTag = true;
                i = m[0].length;
            }

            for (;;) {
                var c = s.charAt(i);
                if ((c === "#" || c === ".") && /[\w-]/.test(s.charAt(i + 1))) {
                    var nm = /^[\w-]+/.exec(s.slice(i + 1))[0];
                    if (c === "#") {
                        id = nm;
                    } else {
                        classes.push(nm);
                    }
                    i += 1 + nm.length;
                } else if (c === "(") {
                    var close = findClose(s, i);
                    if (close < 0) {
                        throw new ConvertError(
                            "A ( in the attributes is never closed.",
                            no,
                        );
                    }
                    attrs = attrs.concat(parseAttrList(s.slice(i + 1, close)));
                    i = close + 1;
                } else if (s.startsWith("&attributes", i)) {
                    var pc = findClose(s, s.indexOf("(", i));
                    warn(
                        "&attributes(...) is not supported and was skipped.",
                        no,
                        "warn",
                    );
                    i = pc < 0 ? s.length : pc + 1;
                } else {
                    break;
                }
            }

            if (!hasTag && id === null && !classes.length && !attrs.length) {
                warn(
                    "This line was not understood and was kept as plain text.",
                    no,
                    "warn",
                );
                return { node: { type: "text", text: s }, innermost: null };
            }

            /* merge the shorthand and the (attributes) */
            var finalAttrs = [],
                extraClass = [];
            if (id !== null) {
                finalAttrs.push({ name: "id", value: id });
            }
            attrs.forEach(function (a) {
                if (a.name === "class" && a.value !== null) {
                    extraClass.push(a.value);
                } else if (a.name === "id" && id !== null) {
                    return;
                } else {
                    finalAttrs.push(a);
                }
            });
            var allClasses = classes.concat(extraClass).join(" ");
            if (allClasses) {
                finalAttrs.splice(id !== null ? 1 : 0, 0, {
                    name: "class",
                    value: allClasses,
                });
            }
            node.attrs = finalAttrs;

            var rest = s.slice(i),
                innermost = node,
                dot = false;
            if (rest.charAt(0) === "/") {
                rest = rest.slice(1);
            }
            if (/^\.\s*$/.test(rest)) {
                dot = true;
            } else if (rest.charAt(0) === ":") {
                var nested = parseTagLine(rest.slice(1).trim(), no);
                node.children.push(nested.node);
                innermost = nested.innermost || node;
            } else if (rest.charAt(0) === "=" || rest.slice(0, 2) === "!=") {
                node.children.push({
                    type: "text",
                    text: placeholder(rest.replace(/^!?=/, "")),
                });
            } else if (rest.charAt(0) === " ") {
                node.children = node.children.concat(
                    inlineNodes(rest.slice(1), no),
                );
            } else if (rest.trim()) {
                warn(
                    'Unexpected "' + rest.charAt(0) + '" after the tag name.',
                    no,
                    "warn",
                );
            }
            return { node: node, innermost: innermost, dot: dot };
        }

        function addText(parent, nodes) {
            nodes.forEach(function (nd) {
                var last = parent.children[parent.children.length - 1];
                if (
                    nd.type === "text" &&
                    last &&
                    last.type === "text" &&
                    !last.raw
                ) {
                    nd.text = " " + nd.text;
                }
                parent.children.push(nd);
            });
        }

        while (pos < lines.length) {
            var L = lines[pos],
                trimmed = L.text.trim();
            if (!trimmed) {
                pos++;
                continue;
            }
            var ind = indentOf(L.text);
            pos++;

            /* attributes written over several lines:  input(\n  type="text"\n) */
            var openAttrs = /^(?:[A-Za-z_][\w:-]*)?(?:[#.][\w-]+)*\(/.exec(
                trimmed,
            );
            if (openAttrs) {
                while (
                    findClose(trimmed, openAttrs[0].length - 1) < 0 &&
                    pos < lines.length
                ) {
                    trimmed += " " + lines[pos].text.trim();
                    pos++;
                }
            }
            while (stack.length && stack[stack.length - 1].indent >= ind) {
                stack.pop();
            }
            var parent = stack.length ? stack[stack.length - 1].node : root;

            var dm = /^doctype\b\s*(.*)$/.exec(trimmed);
            if (dm) {
                parent.children.push({
                    type: "doctype",
                    text: dm[1] || "html",
                });
                continue;
            }

            if (trimmed.slice(0, 3) === "//-") {
                takeBlock(ind);
                continue;
            }
            if (trimmed.slice(0, 2) === "//") {
                var text = trimmed.slice(2).trim(),
                    block = takeBlock(ind);
                if (block.length) {
                    text = (text ? text + "\n" : "") + block.join("\n");
                }
                parent.children.push({ type: "comment", text: text });
                continue;
            }
            if (trimmed.charAt(0) === "|") {
                addText(
                    parent,
                    inlineNodes(trimmed.replace(/^\|\s?/, ""), L.no),
                );
                continue;
            }
            if (
                /^(if|else|unless|each|for|while|case|when|default|mixin|include|extends|block|append|prepend|yield)\b/.test(
                    trimmed,
                ) ||
                /^[-+:]/.test(trimmed)
            ) {
                warn(
                    'Pug logic is not supported and was skipped: "' +
                        trimmed.slice(0, 40) +
                        (trimmed.length > 40 ? "..." : "") +
                        '"',
                    L.no,
                    "warn",
                );
                takeBlock(ind);
                continue;
            }
            if (trimmed.charAt(0) === "=" || trimmed.slice(0, 2) === "!=") {
                parent.children.push({
                    type: "text",
                    text: placeholder(trimmed.replace(/^!?=/, "")),
                });
                continue;
            }
            if (trimmed.charAt(0) === "<") {
                parent.children.push({ type: "text", text: trimmed });
                continue;
            }

            var res = parseTagLine(trimmed, L.no);
            parent.children.push(res.node);
            if (res.dot) {
                var raw = takeBlock(ind);
                if (raw.length) {
                    res.node.children.push({
                        type: "text",
                        text: raw.join("\n"),
                        raw: true,
                    });
                }
            } else if (res.innermost && res.innermost.type === "element") {
                stack.push({ indent: ind, node: res.innermost });
            }
        }
        return normalize(root.children);
    }

    /* ==========================================================
     WRITER 1 and 3: HTML and JSX (they share one layout engine)
     ========================================================== */
    function openTagLines(ind, unit, tag, attrs, selfClose, closeSuffix) {
        var single =
            ind +
            "<" +
            tag +
            (attrs.length ? " " + attrs.join(" ") : "") +
            (selfClose ? closeSuffix : ">");
        if (single.length <= 100 || attrs.length < 2) {
            return [single];
        }
        var lines = [ind + "<" + tag];
        attrs.forEach(function (a) {
            lines.push(ind + unit + a);
        });
        lines.push(ind + (selfClose ? closeSuffix.replace(/^ /, "") : ">"));
        return lines;
    }

    function layoutTree(nodes, opt, fmt) {
        var unit = repeat(" ", opt.indent),
            lines = [];

        function pad(level) {
            return repeat(unit, level);
        }

        function inlineContent(kids, preserve) {
            var out = "";
            kids.forEach(function (k, idx) {
                if (k.type === "text") {
                    var t = k.text;
                    if (!preserve) {
                        if (idx === 0) {
                            t = t.replace(/^\s+/, "");
                        }
                        if (idx === kids.length - 1) {
                            t = t.replace(/\s+$/, "");
                        }
                    }
                    out += preserve ? fmt.preText(t) : fmt.text(t);
                } else {
                    var tag = fmt.tagName(k),
                        attrs = fmt.attrs(k);
                    if (VOID.indexOf(lower(k.tag)) !== -1) {
                        out +=
                            "<" +
                            tag +
                            (attrs.length ? " " + attrs.join(" ") : "") +
                            fmt.voidClose;
                    } else {
                        out +=
                            "<" +
                            tag +
                            (attrs.length ? " " + attrs.join(" ") : "") +
                            ">" +
                            inlineContent(k.children, preserve) +
                            "</" +
                            tag +
                            ">";
                    }
                }
            });
            return out;
        }

        function emitChildren(kids, level) {
            blockKids(kids).forEach(function (k) {
                if (k.type === "text") {
                    lines.push(
                        pad(level) + (k.raw ? k.text : fmt.text(k.text)),
                    );
                } else if (k.type === "comment") {
                    lines.push(pad(level) + fmt.comment(k.text));
                } else if (k.type === "doctype") {
                    if (fmt.doctype) {
                        lines.push(pad(level) + fmt.doctype(k.text));
                    }
                } else {
                    emitElement(k, level);
                }
            });
        }

        function emitElement(node, level) {
            var ind = pad(level),
                ltag = lower(node.tag),
                tag = fmt.tagName(node),
                attrs = fmt.attrs(node);
            if (fmt.beforeElement) {
                fmt.beforeElement(node);
            }

            if (VOID.indexOf(ltag) !== -1) {
                openTagLines(
                    ind,
                    unit,
                    tag,
                    attrs,
                    true,
                    fmt.voidClose,
                ).forEach(function (l) {
                    lines.push(l);
                });
                return;
            }
            var kids = node.children,
                closeTag = "</" + tag + ">";

            if (RAW_TEXT.indexOf(ltag) !== -1) {
                var rawText = kids
                    .map(function (k) {
                        return k.text || "";
                    })
                    .join("");
                var opening = openTagLines(ind, unit, tag, attrs, false, "");
                if (!rawText.trim()) {
                    opening[opening.length - 1] += closeTag;
                    opening.forEach(function (l) {
                        lines.push(l);
                    });
                    return;
                }
                if (fmt.rawElement) {
                    fmt.rawElement(
                        node,
                        rawText,
                        level,
                        opening,
                        closeTag,
                        lines,
                        pad,
                    );
                    return;
                }
                opening.forEach(function (l) {
                    lines.push(l);
                });
                dedent(rawText).forEach(function (l) {
                    lines.push(l ? pad(level + 1) + l : "");
                });
                lines.push(ind + closeTag);
                return;
            }
            if (PRESERVE.indexOf(ltag) !== -1) {
                var op = openTagLines(ind, unit, tag, attrs, false, "");
                op[op.length - 1] += inlineContent(kids, true) + closeTag;
                op.forEach(function (l) {
                    lines.push(l);
                });
                return;
            }
            if (!hasContent(kids)) {
                var empty = openTagLines(ind, unit, tag, attrs, false, "");
                empty[empty.length - 1] += closeTag;
                empty.forEach(function (l) {
                    lines.push(l);
                });
                return;
            }
            if (inlineOnly(kids)) {
                var inl = inlineContent(kids, false);
                var oneLine = openTagLines(ind, unit, tag, attrs, false, "");
                if (
                    oneLine.length === 1 &&
                    (oneLine[0] + inl + closeTag).length <= 110
                ) {
                    lines.push(oneLine[0] + inl + closeTag);
                } else {
                    oneLine.forEach(function (l) {
                        lines.push(l);
                    });
                    lines.push(pad(level + 1) + inl);
                    lines.push(ind + closeTag);
                }
                return;
            }
            openTagLines(ind, unit, tag, attrs, false, "").forEach(
                function (l) {
                    lines.push(l);
                },
            );
            emitChildren(kids, level + 1);
            lines.push(ind + closeTag);
        }

        return { lines: lines, emitChildren: emitChildren, pad: pad };
    }

    /* ---------- HTML writer ---------- */
    function toHtml(nodes, opt) {
        var fmt = {
            voidClose: ">",
            tagName: function (n) {
                return n.tag;
            },
            attrs: function (n) {
                return n.attrs.map(function (a) {
                    if (a.value === null) {
                        return a.name;
                    }
                    var v = String(a.value);
                    if (v.indexOf('"') !== -1 && v.indexOf("'") === -1) {
                        return a.name + "='" + v + "'";
                    }
                    return a.name + '="' + v.replace(/"/g, "&quot;") + '"';
                });
            },
            text: function (t) {
                return t;
            },
            preText: function (t) {
                return t;
            },
            comment: function (t) {
                return "<!-- " + t + " -->";
            },
            doctype: function (t) {
                return "<!DOCTYPE " + (t || "html") + ">";
            },
        };
        var engine = layoutTree(nodes, opt, fmt);
        engine.emitChildren(nodes, 0);
        return engine.lines.join("\n");
    }

    /* ---------- JSX writer ---------- */
    function jsxText(t) {
        var out = "",
            last = 0,
            m,
            re = /\{\{([\s\S]+?)\}\}/g;
        function esc(part) {
            return part.replace(/[{}>]/g, function (ch) {
                return ch === "{" ? '{"{"}' : ch === "}" ? '{"}"}' : "&gt;";
            });
        }
        while ((m = re.exec(t)) !== null) {
            out += esc(t.slice(last, m.index)) + "{" + m[1].trim() + "}";
            last = m.index + m[0].length;
        }
        return out + esc(t.slice(last));
    }

    function cssToJsxStyle(css) {
        var parts = css
                .split(";")
                .map(function (d) {
                    return d.trim();
                })
                .filter(Boolean),
            pairs = [];
        for (var i = 0; i < parts.length; i++) {
            var c = parts[i].indexOf(":");
            if (c < 0) {
                return null;
            }
            var prop = parts[i].slice(0, c).trim(),
                val = parts[i].slice(c + 1).trim();
            var key = prop
                .replace(/^-ms-/, "ms-")
                .replace(/-([a-z])/g, function (all, ch) {
                    return ch.toUpperCase();
                });
            if (/^--/.test(prop)) {
                key = JSON.stringify(prop);
            }
            pairs.push(key + ": " + JSON.stringify(val));
        }
        return "{ " + pairs.join(", ") + " }";
    }

    function jsxAttr(a, tagLower, warn, line) {
        var name = a.name,
            lname = lower(name),
            value = a.value;

        if (/^on[a-z]+$/.test(lname)) {
            var evt =
                EVENT_NAMES[lname] ||
                "on" + lname.charAt(2).toUpperCase() + lname.slice(3);
            var body = decodeEntities(value || "")
                .trim()
                .replace(/;$/, "");
            warn(
                "The inline handler " +
                    name +
                    " became a React arrow function. Please check it.",
                line,
                "info",
            );
            return evt + "={() => { " + body + " }}";
        }

        var jsxName = HTML_TO_JSX[lname] || name;
        if (SVG_KEBAB.test(name)) {
            jsxName = name.replace(/-([a-z])/g, function (all, ch) {
                return ch.toUpperCase();
            });
        }
        if (/^(data|aria)-/.test(lname)) {
            jsxName = name;
        } else if (
            jsxName === name &&
            name.indexOf("-") !== -1 &&
            !/^(data|aria)-/.test(lname)
        ) {
            jsxName = name.replace(/-([a-z])/g, function (all, ch) {
                return ch.toUpperCase();
            });
        }
        if (
            tagLower === "input" ||
            tagLower === "textarea" ||
            tagLower === "select"
        ) {
            if (lname === "value") {
                jsxName = "defaultValue";
            }
            if (lname === "checked") {
                jsxName = "defaultChecked";
            }
        }

        if (value === null) {
            return jsxName;
        }

        if (lname === "style") {
            if (value.indexOf("{{") === -1) {
                var obj = cssToJsxStyle(decodeEntities(value));
                if (obj) {
                    return "style={" + obj + "}";
                }
            }
            warn(
                "A style attribute could not be converted and was removed.",
                line,
                "warn",
            );
            return null;
        }

        var whole = /^\{\{([\s\S]+)\}\}$/.exec(value);
        if (whole && value.indexOf("{{", 2) === -1) {
            return jsxName + "={" + whole[1].trim() + "}";
        }
        if (value.indexOf("{{") !== -1) {
            var tpl = decodeEntities(value)
                .replace(/\\/g, "\\\\")
                .replace(/`/g, "\\`")
                .replace(/\$\{/g, "\\${");
            tpl = tpl.replace(/\{\{([\s\S]+?)\}\}/g, function (all, expr) {
                return "${" + expr.trim() + "}";
            });
            return jsxName + "={`" + tpl + "`}";
        }
        if (
            value.indexOf('"') !== -1 ||
            value.indexOf("&quot;") !== -1 ||
            value.indexOf("\n") !== -1
        ) {
            return jsxName + "={" + JSON.stringify(decodeEntities(value)) + "}";
        }
        return jsxName + '="' + value + '"';
    }

    function toJsx(nodes, opt, warn) {
        var seenDoc = false,
            seenScript = false;
        var fmt = {
            voidClose: " />",
            tagName: function (n) {
                return n.tag;
            },
            attrs: function (n) {
                var out = [],
                    tl = lower(n.tag);
                n.attrs.forEach(function (a) {
                    var s = jsxAttr(a, tl, warn, n.line);
                    if (s) {
                        out.push(s);
                    }
                });
                return out;
            },
            text: jsxText,
            preText: function (t) {
                return /[\n{}<>]/.test(t)
                    ? "{" + JSON.stringify(decodeEntities(t)) + "}"
                    : jsxText(t);
            },
            comment: function (t) {
                return "{/* " + t.replace(/\*\//g, "* /") + " */}";
            },
            doctype: null,
            beforeElement: function (n) {
                var tl = lower(n.tag);
                if (
                    !seenDoc &&
                    (tl === "html" || tl === "head" || tl === "body")
                ) {
                    seenDoc = true;
                    warn(
                        "<html>, <head> and <body> cannot be used inside a React component. Use them in index.html or your framework layout.",
                        n.line,
                        "warn",
                    );
                }
                if (tl === "script" && !seenScript) {
                    seenScript = true;
                    warn(
                        "<script> content does not run inside React. It is kept as text only.",
                        n.line,
                        "warn",
                    );
                }
            },
            rawElement: function (
                node,
                rawText,
                level,
                opening,
                closeTag,
                lines,
                pad,
            ) {
                var body = dedent(rawText)
                    .join("\n")
                    .replace(/\\/g, "\\\\")
                    .replace(/`/g, "\\`")
                    .replace(/\$\{/g, "\\${");
                opening.forEach(function (l) {
                    lines.push(l);
                });
                lines.push(pad(level + 1) + "{`" + body + "`}");
                lines.push(pad(level) + closeTag);
            },
        };

        (function fixTextareas(list) {
            list.forEach(function (n) {
                if (n.type !== "element") {
                    return;
                }
                if (
                    lower(n.tag) === "textarea" &&
                    n.children.length &&
                    n.children.every(function (c) {
                        return c.type === "text";
                    })
                ) {
                    n.attrs.push({
                        name: "value",
                        value: n.children
                            .map(function (c) {
                                return c.text;
                            })
                            .join("")
                            .replace(/^\n/, ""),
                    });
                    n.children = [];
                }
                fixTextareas(n.children);
            });
        })(nodes);

        var roots = blockKids(nodes).filter(function (k) {
            return k.type !== "doctype";
        });
        if (
            blockKids(nodes).some(function (k) {
                return k.type === "doctype";
            })
        ) {
            warn(
                "The <!DOCTYPE> line was removed. It does not belong in a React component.",
                null,
                "info",
            );
        }

        var needFragment =
            roots.length > 1 ||
            (roots.length === 1 && roots[0].type !== "element");
        var wrapped = roots;
        if (needFragment) {
            wrapped = [
                {
                    type: "element",
                    tag: "__fragment__",
                    attrs: [],
                    children: roots,
                },
            ];
        }

        var engine = layoutTree(wrapped, opt, fmt);
        engine.emitChildren(wrapped, opt.wrap ? 2 : 0);
        var body = engine.lines
            .join("\n")
            .replace(/<__fragment__>/g, "<>")
            .replace(/<\/__fragment__>/g, "</>");

        if (!opt.wrap) {
            return body;
        }
        var unit = repeat(" ", opt.indent);
        return (
            "export default function " +
            opt.name +
            "() {\n" +
            unit +
            "return (\n" +
            body +
            "\n" +
            unit +
            ");\n}"
        );
    }

    /* ==========================================================
     WRITER 2: PUG
     ========================================================== */
    var PUG_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

    function pugString(v) {
        v = decodeEntities(v);
        var q = v.indexOf('"') !== -1 && v.indexOf("'") === -1 ? "'" : '"';
        var esc = v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
        esc = q === '"' ? esc.replace(/"/g, '\\"') : esc.replace(/'/g, "\\'");
        return q + esc + q;
    }

    function pugAttrValue(v) {
        var whole = /^\{\{([\s\S]+)\}\}$/.exec(v);
        if (whole && v.indexOf("{{", 2) === -1) {
            return whole[1].trim();
        }
        if (v.indexOf("{{") !== -1) {
            var tpl = decodeEntities(v)
                .replace(/\\/g, "\\\\")
                .replace(/`/g, "\\`")
                .replace(/\$\{/g, "\\${");
            return (
                "`" +
                tpl.replace(/\{\{([\s\S]+?)\}\}/g, function (all, expr) {
                    return "${" + expr.trim() + "}";
                }) +
                "`"
            );
        }
        return pugString(v);
    }

    function pugText(t) {
        return t
            .replace(/([#!])(?=[{\[])/g, "\\$1")
            .replace(/\{\{([\s\S]+?)\}\}/g, function (all, expr) {
                return "#{" + expr.trim() + "}";
            });
    }

    function pugParts(node) {
        var id = null,
            classes = [],
            rest = [];
        node.attrs.forEach(function (a) {
            if (
                a.name === "id" &&
                a.value !== null &&
                id === null &&
                PUG_NAME.test(a.value)
            ) {
                id = a.value;
                return;
            }
            if (a.name === "class" && a.value !== null && a.value.trim()) {
                var tokens = a.value.trim().split(/\s+/);
                if (
                    tokens.every(function (t) {
                        return PUG_NAME.test(t);
                    }) &&
                    classes.length === 0
                ) {
                    classes = tokens;
                    return;
                }
            }
            rest.push(a);
        });
        var tag = node.tag;
        if (lower(tag) === "div" && (id !== null || classes.length)) {
            tag = "";
        }
        var head =
            tag +
            (id !== null ? "#" + id : "") +
            classes
                .map(function (c) {
                    return "." + c;
                })
                .join("");
        if (!head) {
            head = "div";
        }
        var attrs = rest.map(function (a) {
            var name = /^[\w:-]+$/.test(a.name) ? a.name : pugString(a.name);
            return a.value === null ? name : name + "=" + pugAttrValue(a.value);
        });
        return { head: head, attrs: attrs };
    }

    function pugInline(kids, insideBracket) {
        var out = "";
        kids.forEach(function (k, idx) {
            if (k.type === "text") {
                var t = k.text;
                if (idx === 0) {
                    t = t.replace(/^\s+/, "");
                }
                if (idx === kids.length - 1) {
                    t = t.replace(/\s+$/, "");
                }
                t = pugText(t);
                out += insideBracket ? t.replace(/\]/g, "&#93;") : t;
            } else {
                var p = pugParts(k),
                    inner = "";
                if (
                    VOID.indexOf(lower(k.tag)) === -1 &&
                    hasContent(k.children)
                ) {
                    inner = " " + pugInline(k.children, true);
                }
                out +=
                    "#[" +
                    p.head +
                    (p.attrs.length ? "(" + p.attrs.join(" ") + ")" : "") +
                    inner +
                    "]";
            }
        });
        return out;
    }

    function toPug(nodes, opt) {
        var unit = repeat(" ", opt.indent),
            lines = [];
        function pad(l) {
            return repeat(unit, l);
        }

        function emit(kids, level) {
            blockKids(kids).forEach(function (k) {
                if (k.type === "doctype") {
                    lines.push(pad(level) + "doctype " + (k.text || "html"));
                } else if (k.type === "comment") {
                    if (k.text.indexOf("\n") === -1) {
                        lines.push(pad(level) + "// " + k.text);
                    } else {
                        lines.push(pad(level) + "//");
                        k.text.split("\n").forEach(function (l) {
                            lines.push(pad(level + 1) + l.trim());
                        });
                    }
                } else if (k.type === "text") {
                    if (k.raw) {
                        k.text.split("\n").forEach(function (l) {
                            lines.push(pad(level) + "| " + pugText(l));
                        });
                    } else {
                        lines.push(pad(level) + "| " + pugText(k.text));
                    }
                } else {
                    emitEl(k, level);
                }
            });
        }

        function headLines(node, level, suffix) {
            var p = pugParts(node),
                single =
                    pad(level) +
                    p.head +
                    (p.attrs.length ? "(" + p.attrs.join(" ") + ")" : "");
            if ((single + suffix).length <= 110 || p.attrs.length < 2) {
                return [single + suffix];
            }
            var out = [pad(level) + p.head + "("];
            p.attrs.forEach(function (a) {
                out.push(pad(level + 1) + a);
            });
            out.push(pad(level) + ")" + suffix);
            return out;
        }

        function emitEl(node, level) {
            var ltag = lower(node.tag),
                kids = node.children;
            if (VOID.indexOf(ltag) !== -1) {
                headLines(node, level, "").forEach(function (l) {
                    lines.push(l);
                });
                return;
            }

            var allText =
                kids.length > 0 &&
                kids.every(function (k) {
                    return k.type === "text";
                });
            if (
                RAW_TEXT.indexOf(ltag) !== -1 ||
                (PRESERVE.indexOf(ltag) !== -1 && allText)
            ) {
                var raw = kids
                    .map(function (k) {
                        return k.text;
                    })
                    .join("");
                if (!raw.trim()) {
                    headLines(node, level, "").forEach(function (l) {
                        lines.push(l);
                    });
                    return;
                }
                var hl = headLines(node, level, ".");
                hl.forEach(function (l) {
                    lines.push(l);
                });
                var body =
                    RAW_TEXT.indexOf(ltag) !== -1
                        ? dedent(raw)
                        : raw.replace(/^\n/, "").split("\n");
                body.forEach(function (l) {
                    lines.push(l ? pad(level + 1) + l : "");
                });
                return;
            }
            if (!hasContent(kids)) {
                headLines(node, level, "").forEach(function (l) {
                    lines.push(l);
                });
                return;
            }
            if (inlineOnly(kids)) {
                headLines(node, level, " " + pugInline(kids)).forEach(
                    function (l) {
                        lines.push(l);
                    },
                );
                return;
            }
            headLines(node, level, "").forEach(function (l) {
                lines.push(l);
            });
            emit(kids, level + 1);
        }

        emit(nodes, 0);
        return lines.join("\n");
    }

    /* ==========================================================
     JSON  <->  JavaScript object
     ========================================================== */
    function tokenizeLiteral(src, warn) {
        var tokens = [],
            i = 0,
            n = src.length;
        function fail(msg, at) {
            var before = src.slice(0, at),
                line = lineAt(src, at);
            throw new ConvertError(msg, line, at - before.lastIndexOf("\n"));
        }
        while (i < n) {
            var c = src.charAt(i);
            if (/\s/.test(c)) {
                i++;
                continue;
            }
            if (c === "/" && src.charAt(i + 1) === "/") {
                var nl = src.indexOf("\n", i);
                i = nl < 0 ? n : nl;
                continue;
            }
            if (c === "/" && src.charAt(i + 1) === "*") {
                var ce = src.indexOf("*/", i + 2);
                i = ce < 0 ? n : ce + 2;
                continue;
            }
            if ("{}[]:,".indexOf(c) !== -1) {
                tokens.push({ t: c, at: i });
                i++;
                continue;
            }
            if (c === '"' || c === "'") {
                var e = skipString(src, i);
                if (src.charAt(e - 1) !== c || e - i < 2) {
                    fail("This string is never closed.", i);
                }
                tokens.push({ t: "str", v: unquoteJs(src.slice(i, e)), at: i });
                i = e;
                continue;
            }
            if (c === "`") {
                var te = skipTemplate(src, i),
                    tl = src.slice(i, te);
                if (tl.indexOf("${") !== -1) {
                    fail(
                        "Template strings with ${ } cannot be converted to data.",
                        i,
                    );
                }
                tokens.push({ t: "str", v: unquoteJs(tl), at: i });
                i = te;
                continue;
            }
            var nm =
                /^[+-]?(?:0[xX][\da-fA-F]+|0[bB][01]+|0[oO][0-7]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/.exec(
                    src.slice(i),
                );
            if (nm && (/[\d.]/.test(c) || /[\d.]/.test(src.charAt(i + 1)))) {
                tokens.push({
                    t: "num",
                    v: Number(nm[0].replace(/_/g, "")),
                    at: i,
                });
                i += nm[0].length;
                continue;
            }
            var im = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
            if (im) {
                if (/^\s*\(/.test(src.slice(i + im[0].length))) {
                    fail(
                        '"' +
                            im[0] +
                            '" is a variable or function. Only plain data can be converted.',
                        i,
                    );
                }
                tokens.push({ t: "id", v: im[0], at: i });
                i += im[0].length;
                continue;
            }
            if (c === "-" && /^-Infinity/.test(src.slice(i))) {
                tokens.push({ t: "num", v: -Infinity, at: i });
                i += 9;
                continue;
            }
            if (src.slice(i, i + 3) === "...") {
                fail("The spread operator (...) cannot be converted.", i);
            }
            fail('Unexpected "' + c + '".', i);
        }
        return tokens;
    }

    function parseLiteral(src, warn) {
        var tokens = tokenizeLiteral(src, warn),
            p = 0,
            converted = {};

        function where(tok) {
            var before = src.slice(0, tok.at);
            return [lineAt(src, tok.at), tok.at - before.lastIndexOf("\n")];
        }
        function fail(msg, tok) {
            var w = tok ? where(tok) : [lineAt(src, src.length), 1];
            throw new ConvertError(msg, w[0], w[1]);
        }
        function peek() {
            return tokens[p];
        }

        function value() {
            var tok = tokens[p++];
            if (!tok) {
                fail("The data ends too early.");
            }
            if (tok.t === "{") {
                var pairs = [];
                if (peek() && peek().t === "}") {
                    p++;
                    return { k: "obj", pairs: pairs };
                }
                for (;;) {
                    var key = tokens[p++];
                    if (!key) {
                        fail("An object is never closed with }.");
                    }
                    if (key.t === "}") {
                        break;
                    }
                    var name;
                    if (key.t === "str" || key.t === "id") {
                        name = key.v;
                    } else if (key.t === "num") {
                        name = String(key.v);
                    } else {
                        fail("Expected a key here.", key);
                    }
                    var colon = tokens[p++];
                    if (!colon || colon.t !== ":") {
                        fail(
                            'Expected : after the key "' + name + '".',
                            colon || key,
                        );
                    }
                    pairs.push([name, value()]);
                    var after = tokens[p++];
                    if (!after) {
                        fail("An object is never closed with }.");
                    }
                    if (after.t === "}") {
                        break;
                    }
                    if (after.t !== ",") {
                        fail("Expected , or } here.", after);
                    }
                }
                return { k: "obj", pairs: pairs };
            }
            if (tok.t === "[") {
                var items = [];
                if (peek() && peek().t === "]") {
                    p++;
                    return { k: "arr", items: items };
                }
                for (;;) {
                    if (peek() && peek().t === "]") {
                        p++;
                        break;
                    }
                    items.push(value());
                    var nx = tokens[p++];
                    if (!nx) {
                        fail("An array is never closed with ].");
                    }
                    if (nx.t === "]") {
                        break;
                    }
                    if (nx.t !== ",") {
                        fail("Expected , or ] here.", nx);
                    }
                }
                return { k: "arr", items: items };
            }
            if (tok.t === "str") {
                return { k: "str", v: tok.v };
            }
            if (tok.t === "num") {
                if (!isFinite(tok.v)) {
                    converted[String(tok.v)] = true;
                    return { k: "lit", v: null };
                }
                return { k: "num", v: tok.v };
            }
            if (tok.t === "id") {
                if (tok.v === "true") {
                    return { k: "lit", v: true };
                }
                if (tok.v === "false") {
                    return { k: "lit", v: false };
                }
                if (tok.v === "null") {
                    return { k: "lit", v: null };
                }
                if (
                    tok.v === "undefined" ||
                    tok.v === "NaN" ||
                    tok.v === "Infinity"
                ) {
                    converted[tok.v] = true;
                    return { k: "lit", v: null };
                }
                fail(
                    '"' +
                        tok.v +
                        '" is a variable or function. Only plain data can be converted.',
                    tok,
                );
            }
            fail('Unexpected "' + tok.t + '".', tok);
        }

        var tree = value();
        if (p < tokens.length) {
            fail(
                "Only one object or array can be converted at a time.",
                tokens[p],
            );
        }
        var names = Object.keys(converted);
        if (names.length) {
            warn(
                names.join(", ") + " is not valid JSON, so it became null.",
                null,
                "info",
            );
        }
        return tree;
    }

    function printJson(node, unit, level) {
        var ind = repeat(unit, level),
            inner = repeat(unit, level + 1);
        if (node.k === "str") {
            return JSON.stringify(node.v);
        }
        if (node.k === "num") {
            return String(node.v);
        }
        if (node.k === "lit") {
            return String(node.v);
        }
        if (node.k === "arr") {
            if (!node.items.length) {
                return "[]";
            }
            return (
                "[\n" +
                node.items
                    .map(function (it) {
                        return inner + printJson(it, unit, level + 1);
                    })
                    .join(",\n") +
                "\n" +
                ind +
                "]"
            );
        }
        if (!node.pairs.length) {
            return "{}";
        }
        return (
            "{\n" +
            node.pairs
                .map(function (pr) {
                    return (
                        inner +
                        JSON.stringify(pr[0]) +
                        ": " +
                        printJson(pr[1], unit, level + 1)
                    );
                })
                .join(",\n") +
            "\n" +
            ind +
            "}"
        );
    }

    function jsString(v) {
        return (
            "'" +
            v
                .replace(/\\/g, "\\\\")
                .replace(/'/g, "\\'")
                .replace(/\n/g, "\\n")
                .replace(/\r/g, "\\r")
                .replace(/\t/g, "\\t") +
            "'"
        );
    }

    function printJs(node, unit, level) {
        var ind = repeat(unit, level),
            inner = repeat(unit, level + 1);
        if (node.k === "str") {
            return jsString(node.v);
        }
        if (node.k === "num" || node.k === "lit") {
            return String(node.v);
        }
        if (node.k === "arr") {
            if (!node.items.length) {
                return "[]";
            }
            var simple = node.items.every(function (it) {
                return it.k === "str" || it.k === "num" || it.k === "lit";
            });
            if (simple) {
                var oneLine =
                    "[" +
                    node.items
                        .map(function (it) {
                            return printJs(it, unit, level);
                        })
                        .join(", ") +
                    "]";
                if (oneLine.length <= 70) {
                    return oneLine;
                }
            }
            return (
                "[\n" +
                node.items
                    .map(function (it) {
                        return inner + printJs(it, unit, level + 1);
                    })
                    .join(",\n") +
                "\n" +
                ind +
                "]"
            );
        }
        if (!node.pairs.length) {
            return "{}";
        }
        return (
            "{\n" +
            node.pairs
                .map(function (pr) {
                    var key = /^[A-Za-z_$][\w$]*$/.test(pr[0])
                        ? pr[0]
                        : jsString(pr[0]);
                    return inner + key + ": " + printJs(pr[1], unit, level + 1);
                })
                .join(",\n") +
            "\n" +
            ind +
            "}"
        );
    }

    function jsonErrorLocation(message, text) {
        var m,
            line = null,
            col = null;
        if ((m = /line (\d+) column (\d+)/i.exec(message)) !== null) {
            line = +m[1];
            col = +m[2];
        } else if ((m = /position (\d+)/i.exec(message)) !== null) {
            var at = +m[1];
            line = lineAt(text, at);
            col = at - text.slice(0, at).lastIndexOf("\n");
        }
        return { line: line, col: col };
    }

    function jsonToJs(code, opt, warn) {
        try {
            JSON.parse(code);
        } catch (e) {
            var loc = jsonErrorLocation(String(e.message), code);
            if (!loc.line) {
                try {
                    parseLiteral(code, function () {});
                } catch (inner) {
                    if (inner instanceof ConvertError && inner.line) {
                        loc = { line: inner.line, col: inner.col };
                    }
                }
            }
            throw new ConvertError(
                "This is not valid JSON: " + e.message,
                loc.line,
                loc.col,
            );
        }
        var tree = parseLiteral(code, warn);
        return (
            "const " +
            opt.varName +
            " = " +
            printJs(tree, repeat(" ", opt.indent), 0) +
            ";"
        );
    }

    function jsToJson(code, opt, warn) {
        var body = code
            .trim()
            .replace(
                /^(?:export\s+default\s+|module\.exports\s*=\s*|(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*(?::[^=]+)?=\s*)/,
                "",
            )
            .replace(/;\s*$/, "");
        var offset = code.length - code.replace(/^\s+/, "").length;
        var tree = parseLiteral(body, function (m, l, lv) {
            warn(m, l, lv);
        });
        var text = printJson(tree, repeat(" ", opt.indent), 0);
        JSON.parse(text); /* a final safety check */
        return text;
    }

    /* ==========================================================
     PUBLIC: convert()
     ========================================================== */
    var MODES = [
        { id: "jsx-html", label: "React JSX → HTML", from: "jsx", to: "html" },
        { id: "jsx-pug", label: "React JSX → PUG", from: "jsx", to: "pug" },
        { id: "html-pug", label: "HTML → PUG", from: "html", to: "pug" },
        { id: "html-jsx", label: "HTML → React JSX", from: "html", to: "jsx" },
        { id: "pug-html", label: "PUG → HTML", from: "pug", to: "html" },
        { id: "pug-jsx", label: "PUG → React JSX", from: "pug", to: "jsx" },
        {
            id: "json-js",
            label: "JSON → JavaScript object",
            from: "json",
            to: "js",
        },
        {
            id: "js-json",
            label: "JavaScript object → JSON",
            from: "js",
            to: "json",
        },
    ];
    var MODE_MAP = {};
    MODES.forEach(function (m) {
        MODE_MAP[m.id] = m;
    });
    var EXTENSIONS = {
        html: "html",
        pug: "pug",
        jsx: "jsx",
        json: "json",
        js: "js",
    };

    function convert(mode, code, options) {
        var info = MODE_MAP[mode];
        var opt = {
            indent: options && options.indent === 4 ? 4 : 2,
            wrap: !options || options.wrap !== false,
            name: (options && options.name) || "Component",
            varName: (options && options.varName) || "data",
        };
        var result = {
            ok: false,
            mode: mode,
            from: info ? info.from : null,
            to: info ? info.to : null,
            ext: info ? EXTENSIONS[info.to] : "txt",
            output: "",
            warnings: [],
            error: null,
            empty: false,
            stats: { elements: 0, inputLines: 0, outputLines: 0 },
        };
        if (!info) {
            result.error = {
                message: "Unknown conversion: " + mode,
                line: null,
                col: null,
            };
            return result;
        }

        code = String(code === undefined || code === null ? "" : code).replace(
            /\r\n?/g,
            "\n",
        );
        result.stats.inputLines = code ? code.split("\n").length : 0;
        if (!code.trim()) {
            result.empty = true;
            return result;
        }

        var seen = {};
        function warn(message, line, level) {
            var key = message + "|" + line;
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            result.warnings.push({
                message: message,
                line: line || null,
                level: level || "warn",
            });
        }

        try {
            var out, tree;
            if (info.from === "json") {
                out = jsonToJs(code, opt, warn);
            } else if (info.from === "js") {
                out = jsToJson(code, opt, warn);
            } else {
                if (info.from === "html") {
                    tree = parseHtml(code, warn);
                } else if (info.from === "jsx") {
                    tree = parseJsx(code, warn);
                } else {
                    tree = parsePug(code, warn);
                }
                result.stats.elements = countElements(tree);
                if (info.to === "html") {
                    out = toHtml(tree, opt);
                } else if (info.to === "pug") {
                    out = toPug(tree, opt);
                } else {
                    out = toJsx(tree, opt, warn);
                }
                if (!out.trim()) {
                    throw new ConvertError(
                        "Nothing could be converted. Check that the input is " +
                            info.from.toUpperCase() +
                            ".",
                    );
                }
            }
            result.output = out;
            result.ok = true;
            result.stats.outputLines = out.split("\n").length;
        } catch (e) {
            if (e instanceof ConvertError) {
                result.error = { message: e.message, line: e.line, col: e.col };
            } else {
                result.error = {
                    message:
                        "Something unexpected went wrong: " +
                        (e && e.message ? e.message : e),
                    line: null,
                    col: null,
                };
            }
        }
        return result;
    }

    /* guess the most useful conversion for the code in the editor */
    function suggestMode(code) {
        var t = String(code || "").trim();
        if (!t) {
            return "jsx-html";
        }
        if (/^[\[{]/.test(t)) {
            try {
                JSON.parse(t);
                return "json-js";
            } catch (e) {
                return "js-json";
            }
        }
        if (
            /^(?:export\s+default|module\.exports|(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=)\s*[\[{]/.test(
                t,
            )
        ) {
            return "js-json";
        }
        if (
            /\bclassName\s*=|\breturn\s*\(?\s*<|\bimport\s+React\b|=>\s*\(?\s*<[A-Za-z]|<>|<[A-Z][A-Za-z.]*[\s\/>]/.test(
                t,
            )
        ) {
            return "jsx-html";
        }
        if (/^\s*<!doctype|^\s*</i.test(t) || /<\/[a-z]/i.test(t)) {
            return "html-pug";
        }
        var looksLikeJs =
            /;\s*$/m.test(t) ||
            /^\s*(?:var|let|const|function|return|import|export|class)\b/m.test(
                t,
            ) ||
            /^\s*[{}]\s*$/m.test(t);
        if (
            !looksLikeJs &&
            !/</.test(t) &&
            /^(?:doctype\b|[A-Za-z][\w-]*(?:[#.][\w-]+)*(?:\(|\s|$)|[#.][\w-]+)/m.test(
                t,
            ) &&
            /\n\s+\S/.test(t)
        ) {
            return "pug-html";
        }
        /* a one-line PUG such as  p.lead Hello  or  a(href="/") Home */
        var jsStart =
            /^(?:console|window|document|alert|require|module|exports|this|new|await|async|Math|JSON|Object|Array)\b/.test(
                t,
            );
        if (
            !looksLikeJs &&
            !jsStart &&
            !/[<>]|=>|function/.test(t) &&
            !/\n/.test(t) &&
            /^(?:doctype\b.*|[A-Za-z][\w-]*(?:[#.][\w-]+)+(?:\(.*\))?(?:\s.*)?|[#.][\w-]+(?:\(.*\))?(?:\s.*)?|[A-Za-z][\w-]*\([^)]*\)(?:\s.*)?)$/.test(
                t,
            )
        ) {
            return "pug-html";
        }
        return "jsx-html";
    }

    var samples = {
        "jsx-html": [
            'import React from "react";',
            "",
            "export default function Card() {",
            '  const user = "Asha";',
            "  return (",
            '    <div className="card" style={{ padding: 16, backgroundColor: "#faf7f2" }}>',
            '      <img src="logo.png" alt="Logo" />',
            '      <h1 className="title">Hello, {user}!</h1>',
            '      <label htmlFor="name">Name</label>',
            '      <input id="name" type="text" disabled />',
            "      <button onClick={() => save()}>Save</button>",
            "      <ul>",
            '        {["HTML", "CSS"].map((s) => <li key={s}>{s}</li>)}',
            "      </ul>",
            "    </div>",
            "  );",
            "}",
        ].join("\n"),
        "html-pug": [
            "<!DOCTYPE html>",
            '<html lang="en">',
            "<head>",
            '  <meta charset="UTF-8">',
            "  <title>My page</title>",
            "</head>",
            "<body>",
            '  <header class="top" id="main-header">',
            "    <h1>Hello <b>world</b>!</h1>",
            '    <a href="/about" class="btn btn-primary">About us</a>',
            "  </header>",
            "  <ul>",
            "    <li>One</li>",
            "    <li>Two</li>",
            "  </ul>",
            '  <img src="cat.png" alt="A cat">',
            "</body>",
            "</html>",
        ].join("\n"),
        "pug-html": [
            "doctype html",
            'html(lang="en")',
            "  head",
            "    title My page",
            "  body",
            "    header#main-header.top",
            "      h1 Hello #[b world]!",
            '      a.btn.btn-primary(href="/about") About us',
            "    ul",
            "      li One",
            "      li Two",
            '    img(src="cat.png" alt="A cat")',
        ].join("\n"),
        "json-js": [
            "{",
            '  "name": "Asha",',
            '  "age": 21,',
            '  "skills": ["HTML", "CSS", "JS"],',
            '  "address": { "city": "Pune", "pin": "411001" },',
            '  "scholarship": null',
            "}",
        ].join("\n"),
        "js-json": [
            "const student = {",
            "  name: 'Asha',",
            "  age: 21,",
            "  // favourite subjects",
            "  skills: ['HTML', 'CSS', 'JS'],",
            "  address: { city: 'Pune', pin: '411001', },",
            "  scholarship: undefined,",
            "};",
        ].join("\n"),
    };
    samples["html-jsx"] = samples["html-pug"];
    samples["jsx-pug"] = samples["jsx-html"];
    samples["pug-jsx"] = samples["pug-html"];

    var api = {
        version: "1.0",
        MODES: MODES,
        convert: convert,
        suggestMode: suggestMode,
        samples: samples,
    };

    global.CodeConverter = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
