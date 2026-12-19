// The parts of CodeMirror 6 that Template Studio uses (odStudioCodeMirror). The build
// (scripts/build-codemirror.mjs) bundles this file into one IIFE whose global is ODCodeMirror.
export {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction
} from "@codemirror/state";
export {
  Decoration,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers
} from "@codemirror/view";
export {
  defaultKeymap,
  indentLess,
  indentMore,
  insertNewlineAndIndent
} from "@codemirror/commands";
export {
  HighlightStyle,
  bracketMatching,
  indentUnit,
  syntaxHighlighting
} from "@codemirror/language";
export { tags } from "@lezer/highlight";
export { html } from "@codemirror/lang-html";
export { css } from "@codemirror/lang-css";
export {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionKeymap,
  completionStatus,
  startCompletion
} from "@codemirror/autocomplete";
export { lintGutter, setDiagnostics } from "@codemirror/lint";
export {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchKeymap,
  setSearchQuery
} from "@codemirror/search";
