// The @fontsource-variable/* packages are CSS-only (package.json "exports"
// resolves the bare specifier straight to index.css, no "types" condition),
// so TS's bundler resolution can't find declarations for the side-effect
// imports (TS2882). These ambient declarations are a pure
// compiler shim — no runtime or exported-interface effect.
declare module '@fontsource-variable/bricolage-grotesque'
declare module '@fontsource-variable/source-serif-4'
declare module '@fontsource-variable/source-serif-4/wght-italic.css'
declare module '@fontsource-variable/jetbrains-mono'
