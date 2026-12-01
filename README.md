# CodeLens

**CodeLens** is a browser-based bug finder and code converter for beginners. Paste or upload your code, and it points out common mistakes line by line, explains each one in plain language, and gives a score. It can also convert between a few common formats. Everything runs in your browser, and no code is sent to a server.

**Live site:** https://codelens-ebon.vercel.app/

## Features

- **Bug Finder:** checks JavaScript, React JSX, HTML and JSON against a set of 53 rules. Each result shows the line, a severity (error, warning or tip), an explanation and a suggested fix.
- **Auto-detect:** picks the language for you, or you can choose it yourself.
- **Score ring:** gives a quality score for the code you checked.
- **Converter:** converts between formats, for example JSX to HTML, and HTML to PUG and back.
- **File upload:** open a code file directly (up to 300 KB).
- **History:** past checks are saved in your browser. You can rename them and export or import them as JSON.
- **Rules page:** every rule is listed from `rules.json`, with filters, a side menu, a print view and a small JSON try box.
- **Help page:** quick-start steps, a keyboard shortcut table, an FAQ, a live demo of the editor, and a feedback form that is saved in your browser.
- **Dark and light themes:** your choice is remembered and applied before the page paints, so there is no flash.
- **Private by design:** drafts and history live in `localStorage` on your own device.

## Pages

| Page | Path | Purpose |
|------|------|---------|
| Home | `index.html` | Introduction, features and FAQ |
| Editor | `pages/editor.html` | Check and convert code |
| History | `pages/history.html` | Saved checks |
| Rules | `pages/rules.html` | The full rule list and how units are used |
| Help | `pages/help.html` | Guide, shortcuts and feedback form |

## Keyboard shortcuts

| Keys | Action |
|------|--------|
| `Ctrl` + `Enter` | Run the check |
| `Ctrl` + `S` | Save the current draft |
| `Tab` | Insert an indent in the editor |
| `Esc` | Let `Tab` move focus out of the editor |

## Tech stack

- HTML5, CSS3 and [Bootstrap 5.3](https://getbootstrap.com/)
- JavaScript (ES6+) and [jQuery 4](https://jquery.com/)
- JSON for the rule set, saved history and exports
- `localStorage` for drafts, history, theme and feedback notes
- No build step and no backend: plain static files

## Project structure

```
codelens/
├── index.html
├── pages/
│   ├── editor.html
│   ├── history.html
│   ├── rules.html
│   └── help.html
├── assets/
│   ├── css/
│   │   └── style.css
│   ├── data/
│   │   ├── rules.json        # the bug rules
│   │   └── coverage.json     # where each syllabus unit is used
│   ├── img/                  # SVG logo, icons and illustrations
│   └── js/
│       ├── bugfinder.js      # the rule engine
│       ├── converter.js      # format conversions
│       ├── storage.js        # drafts and history in localStorage
│       ├── ui.js             # connects the pages to the engine
│       └── jquery-4.0.0.min.js
├── .gitignore
└── README.md
```

## Run it locally

The pages load `rules.json` with `fetch()`, so open the site through a local server rather than by double-clicking the files.

1. Clone the repo:
   ```bash
   git clone https://github.com/<your-username>/codelens.git
   cd codelens
   ```
2. Open the folder in VS Code and install the **Live Server** extension.
3. Right-click `index.html` and choose **Open with Live Server**. It opens at `http://127.0.0.1:5500/`.

All links use root paths such as `/assets/css/style.css`, so serve the folder from its root. Vercel works with no configuration.

## Academic context

CodeLens is a Web Technologies project for the M.Sc. (IT) course. The code is organised around the five course units: HTML5/CSS/Bootstrap, JavaScript, DOM and events, jQuery, and JSON. The Rules page shows where each unit is used.

## Author

**DevSanghavi**, M.Sc. IT, MIT-ADT University, Alandi
GitHub: [@DevSanghavi](https://github.com/DevSanghavi)