// HAGHS icon set, in the pattern of HACS's: Home Assistant loads this module on every page of its frontend
// (`frontend.add_extra_js_url`), so it does one thing only: it registers the icon set `haghs` in
// `window.customIcons`, which Home Assistant's `ha-icon` reads for icons named `haghs:<name>`. No DOM, no requests,
// no listeners, no imports; icon sets other integrations registered stay as they are.

// 24 x 24, one path each, drawn by Home Assistant with its default nonzero fill rule (holes wound the other way).
const ICONS = Object.freeze({
  // The HAGHS mark in one colour: the squircle with the ECG line cut out (dom.js logo(), scaled to 2..22).
  logo:
    "M6.69 2A4.69 4.69 0 0 0 2 6.69V17.31A4.69 4.69 0 0 0 6.69 22H17.31A4.69 4.69 0 0 0 22 17.31V6.69A4.69 4.69 0 0 0 17.31 2z" +
    "M6.38 11L8.17 11L9.5 7.29A1 1 0 0 1 11.39 7.32L13.3 13.26L13.87 11.66A1 1 0 0 1 14.81 11L17.62 11A1 1 0 0 1 17.62 13" +
    "L15.52 13L14.19 16.71A1 1 0 0 1 12.3 16.68L10.39 10.74L9.82 12.34A1 1 0 0 1 8.88 13L6.38 13A1 1 0 0 1 6.38 11z",
});

window.customIcons = window.customIcons || {};
window.customIcons.haghs = {
  // An unknown name gets an empty path (an empty icon), never an error in Home Assistant's icon element.
  // hasOwnProperty, not the newer static hasOwn: the module runs on every page, also in older webviews (iOS < 15.4).
  getIcon: async (name) => ({ path: Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : "" }),
  getIconList: async () => Object.keys(ICONS).map((name) => ({ name, keywords: ["haghs", "health"] })),
};
