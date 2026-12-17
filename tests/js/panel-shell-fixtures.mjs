// Shared scaffolding of the shell tests (not a test file itself): just enough of a browser to construct the panel
// element, whose shadow root is a node of the fake document, and the panel class that haghs-panel.js defines.
import { all } from "./actions-support.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);

// Loads haghs-panel.js under its own query (a fresh module per test file) and returns the panel class it defines
// together with the module's exports.
export async function loadPanel(query) {
  globalThis.HTMLElement ??= class {
    constructor() {
      this.isConnected = true;
      this.classList = { toggle: () => {} };
    }

    attachShadow() {
      const root = globalThis.document.createElement("#shadow-root");
      root.host = this;
      root.querySelectorAll = () => all(root, (node) => node.dataset?.focusKey !== undefined);
      return root;
    }

    dispatchEvent() {}
  };
  globalThis.customElements ??= { get: () => undefined, define: () => {} };
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => "" });

  let Panel = null;
  const define = globalThis.customElements.define;
  globalThis.customElements.define = (name, cls) => {
    Panel = cls;
  };
  try {
    const module = await import(new URL(`haghs-panel.js?${query}`, FRONTEND));
    return { Panel, module };
  } finally {
    globalThis.customElements.define = define;
  }
}
