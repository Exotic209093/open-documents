# CodeMirror 6 (bundled)

The Template Studio code editors (`odStudioCodeMirror`) use [CodeMirror 6](https://codemirror.net/) and its Lezer parsers, under the [MIT licence](LICENSE). They ship as one minified script, the `odCodeMirror` static resource. The packages are used unmodified.

| File                                                           | What                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| `force-app/main/default/staticresources/odCodeMirror.resource` | The bundle: an IIFE whose global is `ODCodeMirror`, licence on top    |
| `entry.mjs`                                                    | What the bundle exports                                               |
| `package.json`, `package-lock.json`                            | The exact package versions (also forced with `overrides`)             |
| `LICENSE`                                                      | The MIT licence shared by every package (Marijn Haverbeke and others) |

Rebuild with `node scripts/build-codemirror.mjs`. It runs `npm ci` in this folder only, then bundles `entry.mjs` with esbuild (ES2020, minified). To update CodeMirror, change the versions in `package.json` (both lists), run `npm install` here, rebuild, and update the package table in `docs/architecture.md` and the licence table in `docs/security-review.md` if a package is added.

Packages: `@codemirror/autocomplete` 6.20.4, `commands` 6.11.2, `lang-css` 6.3.1, `lang-html` 6.4.12, `lang-javascript` 6.2.5, `language` 6.13.1, `lint` 6.9.8, `search` 6.7.3, `state` 6.7.6, `streamparser` 6.0.0, `view` 6.44.3; `@lezer/common` 1.5.7, `css` 1.3.9, `highlight` 1.2.5, `html` 1.3.14, `javascript` 1.5.8, `lr` 1.4.14; `@marijn/find-cluster-break` 1.0.4, `crelt` 1.0.7, `style-mod` 4.1.5, `w3c-keyname` 2.2.8. Build tool: `esbuild` 0.28.2 (not in the bundle).
