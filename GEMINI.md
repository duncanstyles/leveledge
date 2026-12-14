# LevelEdge AI — Project Stack & Constraints

## 1. Hosting & Deployment (Strict)
- This is a static multi-page web application hosted via GitHub (e.g., GitHub Pages).
- **Do not** configure, suggest, or add files for external hosting or cloud platforms (no Firebase, Cloud Run, Vercel, Netlify, Dockerfiles, or deployment scripts).
- **Do not** run deployment commands or connect external deployment services.

## 2. Architecture & Rendering
- **Stack:** Vanilla HTML5, plain CSS (`style.css`, `landing.css`), and vanilla JavaScript.
- **Entry points:** Keep `index.html`, `app.html`, and `live.html` as standalone static HTML pages.
- **Do not** migrate this project to any frontend framework or library (no React, Vue, Svelte, Next.js, Astro, Angular, or Tailwind).
- **Do not** introduce a backend server or SSR. All cloud features (Auth, Postgres, Realtime, Storage, Edge Functions) run directly from the browser via Supabase.

## 3. Modules, Dependencies & Build Tools
- **Zero build step:** Do not add bundlers, transpilers, or package managers (no Vite, Webpack, Parcel, Rollup, TypeScript, `package.json`, or `node_modules`).
- **Keep existing CDN & Import Map loading:**
  - `three` and `three/addons/` are loaded via `<script type="importmap">` from jsDelivr.
  - `@supabase/supabase-js`, `chart.js`, and `jszip` are loaded via `<script>` tags from jsDelivr.
  - Do not replace these with local `npm` packages.
- **Preserve script types:**
  - Keep `main.js`, `cloud.js`, `dashboard.js`, `kinematics.js`, `scene.js`, `utils.js`, and `audio.js` as native ES modules (`import`/`export`).
  - Keep `bleManager.js` (`window.bleManager`) and `nrfSerialDfu.js` (`window.WebSerialDFU`) as classic global scripts unless explicitly asked to refactor them.
- Keep all file and asset paths relative (`./model.3mf`, `images/...`, `index.html`, `app.html`, `live.html`).

## 4. Browser APIs & Hardware Compatibility
- Preserve direct browser usage of Web Bluetooth (`navigator.bluetooth`), Web Serial (`navigator.serial`), Web Audio, Screen Wake Lock, and native `<dialog>` / `popover` elements.

## 5. Workflow & Safety
- Present a brief plan before creating files, deleting files, or changing HTML `<head>` / script loading order.
- Never run `git push`, force-push, or alter Git remotes; leave all commits and pushes to me unless explicitly instructed.