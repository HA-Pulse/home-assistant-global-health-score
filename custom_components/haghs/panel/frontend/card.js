// The HAGHS dashboard card's loader. Home Assistant loads this module on every page of its frontend
// (`frontend.add_extra_js_url`), so it stays small and does nothing until a dashboard shows the card: it defines the
// element, tells Home Assistant's card picker about it and brings the settings form. Everything drawn is card-view.js,
// loaded with the first card. No imports up here, no requests, no listeners.

const TYPE = "haghs-card";
const VIEWS = ["today", "arc", "tile"];
const DEFAULTS = Object.freeze({ view: "today", checkup: true, hide_when_well: false });
// Two texts this module needs before or without the others, in every translated language (a test keeps them equal to
// panel_card_reload and panel_card_description). The first shows on a page opened before HAGHS was updated.
const RELOAD = {
  en: "Please reload this page to see HAGHS.",
  de: "Bitte lade die Seite neu, um HAGHS zu sehen.",
  es: "Recarga esta página para ver HAGHS.",
  fr: "Veuillez recharger cette page pour voir HAGHS.",
  hu: "Töltsd újra az oldalt a HAGHS megjelenítéséhez.",
  it: "Ricarica questa pagina per vedere HAGHS.",
  ja: "HAGHS を表示するには、このページを再読み込みしてください。",
  nl: "Laad deze pagina opnieuw om HAGHS te zien.",
  "pt-BR": "Recarregue esta página para ver o HAGHS.",
};
const DESCRIPTION = {
  en: "The health score of your system and what costs points",
  de: "Wie gesund dein System ist und was Punkte kostet",
  es: "El estado de tu sistema y qué resta puntos",
  fr: "Le score de santé de votre système et ce qui coûte des points",
  hu: "A rendszered egészségpontszáma, és ami pontba kerül",
  it: "Quanto è in salute il tuo sistema e cosa costa punti",
  ja: "システムのヘルススコアと減点の原因",
  nl: "Hoe gezond je systeem is en wat punten kost",
  "pt-BR": "A saúde do seu sistema em uma pontuação e o que custa pontos",
};

let module = null; // the promise of card-view.js, shared by every card on the page
let lastHass = null; // Home Assistant asks for the settings form without one

function view() {
  module = module || import("./card-view.js").catch((error) => {
    module = null; // the next card or the next visit tries again
    throw error;
  });
  return module;
}

// The HAGHS entries of this Home Assistant, from the panel's own registration (administrators only).
function entriesOf(hass) {
  const panel = hass && hass.panels && hass.panels.haghs;
  return (panel && panel.config && panel.config.entries) || [];
}

// Built only when it is defined: it extends the HTMLElement of that moment (see below).
function cardClass() {
  return class HaghsCard extends HTMLElement {
    constructor() {
      super();
      // Home Assistant keeps the element on the page while it hides itself, so it can come back.
      this.connectedWhileHidden = true;
      this.attachShadow({ mode: "open" });
    }

    setConfig(config) {
      if (config.view !== undefined && !VIEWS.includes(config.view)) {
        throw new Error(`HAGHS card: "view" must be one of ${VIEWS.join(", ")}`);
      }
      this._config = { ...DEFAULTS, ...config };
      if (this._config.hide_when_well && !this._view && !this._preview) this.hidden = true; // until it knows better
      this._update();
    }

    set hass(hass) {
      lastHass = hass;
      this._hass = hass;
      this._update();
    }

    get hass() {
      return this._hass;
    }

    // Home Assistant sets it while the dashboard is edited: a card that hides itself shows then.
    set preview(preview) {
      this._preview = preview === true;
      this._update();
    }

    get preview() {
      return this._preview === true;
    }

    connectedCallback() {
      this._loading = false; // back on the page: a drawing that did not load gets another try
      this._update();
    }

    disconnectedCallback() {
      if (this._view) this._view.close();
    }

    _update() {
      if (!this.isConnected || !this._hass || !this._config) return;
      if (this._view) {
        this._view.update(this._hass, this._config, this.preview);
        return;
      }
      if (this._loading) return;
      this._loading = true;
      view().then((loaded) => {
        this._loading = false;
        this._view = this._view || new loaded.CardView(this);
        this._update();
      }, () => {
        this._failed();
      });
    }

    _failed() {
      const box = document.createElement("ha-card");
      box.style.padding = "16px";
      box.textContent = RELOAD[this._hass.language] || RELOAD.en;
      this.shadowRoot.replaceChildren(box);
      if (!this.hidden) return;
      this.hidden = false; // a card that hides itself would look like "all is well"
      this.dispatchEvent(new CustomEvent("card-visibility-changed", { detail: { value: true }, bubbles: true, composed: true }));
    }

    getCardSize() {
      return { today: 5, arc: 4, tile: 1 }[(this._config || DEFAULTS).view];
    }

    getGridOptions() {
      if ((this._config || DEFAULTS).view === "tile") return { columns: 6, min_columns: 6, rows: 1, min_rows: 1 };
      return { columns: 12, min_columns: 6 };
    }

    static getStubConfig(hass) {
      lastHass = hass || lastHass;
      return { ...DEFAULTS };
    }

    static async getConfigForm() {
      return (await view()).configForm(lastHass, entriesOf(lastHass));
    }
  };
}

// Home Assistant's "by entity" list (2026.6 and later): the card for the HAGHS score.
function getEntitySuggestion(hass, entityId) {
  const entity = hass && hass.entities && hass.entities[entityId];
  if (!entity || entity.platform !== "haghs") return null;
  const config = { type: `custom:${TYPE}`, ...DEFAULTS };
  const entries = entriesOf(hass);
  const entry = entries.find((item) => item.entity_id === entityId);
  if (entries.length > 1 && entry) config.entry = entry.entry_id;
  return { config };
}

// Home Assistant replaces the page's list of custom elements while it starts. This module is often there first, and what
// is defined before is unknown afterwards ("Custom element doesn't exist"): so the element waits for the frontend's own.
// A page that stayed open through an update of HAGHS gets this module a second time: the first one stays.
void customElements.whenDefined("home-assistant").then(() => {
  if (!customElements.get(TYPE)) customElements.define(TYPE, cardClass());
});
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === TYPE)) {
  window.customCards.push({
    type: TYPE,
    name: "HAGHS",
    get description() { // read when the picker opens
      return DESCRIPTION[document.querySelector("home-assistant")?.hass?.language] || DESCRIPTION.en;
    },
    preview: true,
    documentationURL: "https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards.md",
    getEntitySuggestion,
  });
}
