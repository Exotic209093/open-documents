# Docify engine (compiled)

The in-browser renderer uses a compiled build of the Docify layout engine. Docify's source is not public; only the build is distributed here, under [its own licence](LICENSE).

| File                                                            | What                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| `force-app/main/default/staticresources/odDocify.resource`      | Zip with `docify_wasm_bg.wasm` and this licence            |
| `force-app/main/default/staticresources/odDocifyFonts.resource` | Bold and wide-coverage fallback fonts, with their licences |
| `force-app/main/default/lwc/odDocify/docifyGlue.js`             | Generated JavaScript bindings for the WebAssembly module   |
| `VERSION`                                                       | Docify commit the build came from                          |

The maintainer rebuilds these with `node scripts/build-docify.mjs <path to a Docify checkout>`, which needs Rust with the `wasm32-unknown-unknown` target and `wasm-pack`.
