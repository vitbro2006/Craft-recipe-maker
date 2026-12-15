import {
  BASE_STYLE_DEFAULTS,
  DEFAULT_RANGE,
  FLAG_PATH,
  LAYER_ID_PATTERN,
  MODULE_ID,
  NON_AREA_DETECTION_MODES,
  PRESET_DEFINITIONS,
  STYLE_LIMITS
} from "./constants.mjs";

/* -------------------------------------------- */
/*  Localization helpers                        */
/* -------------------------------------------- */

/**
 * Localize a key, falling back to a readable string when the key is missing.
 * @param {string} key
 * @param {string} [fallback]
 * @param {object} [data]
 * @returns {string}
 */
export function localize(key, fallback = key, data) {
  const i18n = globalThis.game?.i18n;
  if ( !i18n ) return fallback;
  const result = data ? i18n.format(key, data) : i18n.localize(key);
  return (result === key) ? fallback : result;
}

/**
 * Localize a label which may be either a localization key or an already localized string.
 * @param {string} label
 * @returns {string}
 */
function localizeLabel(label) {
  const i18n = globalThis.game?.i18n;
  if ( !label || !i18n ) return label ?? "";
  const result = i18n.localize(label);
  return result || label;
}

/* -------------------------------------------- */
/*  Configuration accessors                     */
/* -------------------------------------------- */

/** @returns {Record<string, object>} */
function detectionModes() {
  return CONFIG.Canvas?.detectionModes ?? {};
}

/** @returns {Record<string, object>} */
function visionModes() {
  return CONFIG.Canvas?.visionModes ?? {};
}

/** Friendlier labels for the sense types which are most commonly used as vision layers. */
const SENSE_LABEL_KEYS = Object.freeze({
  basicSight: "MULTIVISION.Senses.BasicSight",
  blindsight: "MULTIVISION.Senses.Blindsight"
});

/**
 * Detection modes which can serve as an independent field of view.
 * @returns {object[]}
 */
export function getAreaDetectionModes() {
  return Object.entries(detectionModes())
    .filter(([id, mode]) => (mode?.tokenConfig !== false) && !NON_AREA_DETECTION_MODES.has(id))
    .map(([id, mode]) => {
      const coreLabel = localizeLabel(mode.label) || id;
      const overrideKey = SENSE_LABEL_KEYS[id];
      return {
        id,
        label: overrideKey ? localize(overrideKey, coreLabel) : coreLabel,
        angle: mode.angle !== false,
        walls: mode.walls !== false
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, globalThis.game?.i18n?.lang ?? "en"));
}

/**
 * Vision modes selectable for a layer's appearance.
 * @returns {object[]}
 */
export function getSelectableVisionModes() {
  return Object.values(visionModes())
    .filter(mode => mode?.tokenConfig !== false)
    .map(mode => ({id: mode.id, label: localizeLabel(mode.label) || mode.id}))
    .sort((a, b) => a.label.localeCompare(b.label, globalThis.game?.i18n?.lang ?? "en"));
}

/**
 * Is this detection mode usable as a complete field-of-view sense?
 * @param {string} id
 * @returns {boolean}
 */
export function isAreaDetectionMode(id) {
  return !NON_AREA_DETECTION_MODES.has(id) && !!detectionModes()[id];
}

/**
 * Resolve a valid area detection mode id, using a fallback when needed.
 * @param {*} value
 * @returns {string}
 */
export function resolveDetectionMode(value) {
  const modes = detectionModes();
  const id = (typeof value === "string") ? value : "";
  if ( isAreaDetectionMode(id) ) return id;
  if ( isAreaDetectionMode("basicSight") ) return "basicSight";
  const first = Object.keys(modes).find(modeId => isAreaDetectionMode(modeId));
  return first ?? "basicSight";
}

/**
 * Resolve a valid vision mode id.
 * @param {*} value
 * @returns {string}
 */
export function resolveVisionMode(value) {
  const modes = visionModes();
  const id = (typeof value === "string") ? value : "";
  if ( id && (id in modes) ) return id;
  return ("basic" in modes) ? "basic" : (Object.keys(modes)[0] ?? "basic");
}

/**
 * Get the visual defaults of a vision mode, merged over base style defaults.
 * @param {string} visionMode
 * @returns {{color: string|null, attenuation: number, brightness: number, saturation: number, contrast: number}}
 */
export function getVisionModeDefaults(visionMode) {
  const mode = visionModes()[visionMode];
  const raw = mode?.vision?.defaults ?? {};
  const defaults = {...BASE_STYLE_DEFAULTS};
  for ( const key of ["attenuation", "brightness", "saturation", "contrast"] ) {
    const value = Number(raw[key]);
    if ( raw[key] !== undefined && raw[key] !== null && Number.isFinite(value) ) defaults[key] = value;
  }
  if ( raw.color !== undefined && raw.color !== null && raw.color !== "" ) defaults.color = sanitizeColor(raw.color);
  else defaults.color = null;
  return defaults;
}

/* -------------------------------------------- */
/*  Normalization                               */
/* -------------------------------------------- */

/**
 * Clamp a numeric value to an inclusive range.
 * @param {*} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if ( !Number.isFinite(number) ) return fallback;
  return Math.clamp(number, min, max);
}

/**
 * Normalize a color value to a #rrggbb string or null.
 * @param {*} value
 * @returns {string|null}
 */
export function sanitizeColor(value) {
  if ( value === null || value === undefined || value === "" ) return null;
  const color = String(value).trim();
  if ( /^#[0-9a-f]{3}$/i.test(color) ) {
    const [r, g, b] = color.slice(1);
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if ( /^#[0-9a-f]{6}$/i.test(color) ) return color.toLowerCase();
  return null;
}

/**
 * Normalize a vision range. Null represents unlimited (Infinity) range.
 * @param {*} value
 * @returns {number|null}
 */
export function normalizeRange(value) {
  if ( (value === null) || (value === undefined) || (value === "") || (value === Infinity) ) return null;
  if ( (typeof value === "string") && /^(inf|infinity|∞)$/i.test(value.trim()) ) return null;
  const number = Number(value);
  if ( !Number.isFinite(number) ) return null;
  return Math.max(0, number);
}

/**
 * Create a safe, stable layer id.
 * @returns {string}
 */
export function createLayerId() {
  const utils = globalThis.foundry?.utils;
  const id = utils?.randomID ? utils.randomID(8) : Math.random().toString(36).slice(2, 10);
  return String(id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || `layer${Date.now()}`;
}

/**
 * Normalize a single vision layer definition.
 * @param {object} [raw]
 * @param {object} [options]
 * @param {boolean} [options.generateId=true]       Generate an id if the provided one is missing or invalid
 * @param {number|null} [options.defaultRange=60]   Range used when the raw range is undefined
 * @param {string|null} [options.fallbackDetectionMode]
 * @returns {object}
 */
export function normalizeLayer(raw = {}, {generateId = true, defaultRange = DEFAULT_RANGE, fallbackDetectionMode = null} = {}) {
  const data = (raw && (typeof raw === "object")) ? raw : {};
  const detectionMode = fallbackDetectionMode && isAreaDetectionMode(fallbackDetectionMode)
    ? fallbackDetectionMode : resolveDetectionMode(data.detectionMode);
  const visionMode = resolveVisionMode(data.visionMode);
  const mode = detectionModes()[detectionMode];
  const styleDefaults = getVisionModeDefaults(visionMode);

  let id = (typeof data.id === "string") ? data.id : "";
  if ( !LAYER_ID_PATTERN.test(id) ) id = generateId ? createLayerId() : "";

  const range = ("range" in data) ? normalizeRange(data.range) : defaultRange;
  const rawAngle = (data.angle === undefined) || (data.angle === null) || (data.angle === "") ? 360 : data.angle;
  const angle = (mode?.angle === false) ? 360 : clampNumber(rawAngle, 0, 360, 360);

  const style = {};
  for ( const key of ["attenuation", "brightness", "saturation", "contrast"] ) {
    const limits = STYLE_LIMITS[key];
    style[key] = (data[key] === undefined || data[key] === null || data[key] === "")
      ? styleDefaults[key] : clampNumber(data[key], limits.min, limits.max, styleDefaults[key]);
  }
  style.color = ("color" in data) ? sanitizeColor(data.color) : styleDefaults.color;

  return {
    id,
    enabled: data.enabled !== false,
    label: String(data.label ?? "").trim().slice(0, 80),
    detectionMode,
    visionMode,
    range,
    angle,
    ...style
  };
}

/**
 * Create a new layer from overrides, always assigning a fresh id.
 * @param {object} [overrides]
 * @returns {object}
 */
export function createLayer(overrides = {}) {
  const layer = normalizeLayer({...overrides, id: null}, {generateId: true});
  return layer;
}

/**
 * Numeric range in grid units, with null converted to Infinity.
 * @param {object} layer
 * @returns {number}
 */
export function getLayerRange(layer) {
  return (layer.range === null) ? Infinity : Number(layer.range);
}

/**
 * Effective visual angle, accounting for senses which ignore angle constraints.
 * @param {object} layer
 * @returns {number}
 */
export function getEffectiveAngle(layer) {
  const mode = detectionModes()[layer.detectionMode];
  return (mode?.angle === false) ? 360 : Number(layer.angle);
}

/**
 * Whether the layer's field of view is blocked by walls.
 * @param {object} layer
 * @returns {boolean}
 */
export function isWallsConstrained(layer) {
  return detectionModes()[layer.detectionMode]?.walls !== false;
}

/**
 * Does this layer provide a usable field of view?
 * @param {object} layer
 * @returns {boolean}
 */
export function isUsableLayer(layer) {
  return !!layer?.enabled
    && isAreaDetectionMode(layer.detectionMode)
    && (!!(layer.visionMode in visionModes()))
    && ((layer.range === null) || (Number(layer.range) > 0));
}

/* -------------------------------------------- */
/*  Document access                             */
/* -------------------------------------------- */

/**
 * Resolve the object which stores flags for a TokenDocument, PrototypeToken or Actor.
 * @param {object} document
 * @returns {object|null}
 */
export function resolveFlagTarget(document) {
  if ( !document ) return null;
  if ( document.documentName === "Actor" ) return document.prototypeToken ?? null;
  return document;
}

/**
 * Read raw stored layers from a TokenDocument, PrototypeToken or Actor.
 * @param {object} document
 * @param {object} [options]
 * @param {boolean} [options.raw=false]   Return stored objects without normalization
 * @returns {object[]}
 */
export function getStoredLayers(document, {raw = false} = {}) {
  const target = resolveFlagTarget(document);
  if ( !target ) return [];
  let value;
  try {
    value = target.getFlag ? target.getFlag(MODULE_ID, "layers") : undefined;
  }
  catch {
    value = undefined;
  }
  if ( value === undefined ) value = globalThis.foundry?.utils?.getProperty(target, FLAG_PATH);
  if ( !Array.isArray(value) ) return [];
  if ( raw ) return globalThis.foundry?.utils?.deepClone ? globalThis.foundry.utils.deepClone(value) : value.map(l => ({...l}));
  return value.map(layer => normalizeLayer(layer));
}

/**
 * Get enabled, valid layers for a TokenDocument.
 * @param {object} document
 * @returns {object[]}
 */
export function getUsableLayers(document) {
  return getStoredLayers(document).filter(isUsableLayer);
}

/* -------------------------------------------- */
/*  Presets                                     */
/* -------------------------------------------- */

/**
 * Build the list of presets supported by the current system and configuration.
 * @returns {{id: string, label: string, layer: object}[]}
 */
export function getPresets() {
  const dm = detectionModes();
  const vm = visionModes();
  const presets = [];
  for ( const preset of PRESET_DEFINITIONS ) {
    const req = preset.requires ?? {};
    if ( req.detection && !isAreaDetectionMode(req.detection) ) continue;
    if ( req.vision && !(req.vision in vm) ) continue;
    if ( !(preset.layer.detectionMode in dm) && !isAreaDetectionMode(preset.layer.detectionMode) ) continue;
    const fallbackDetection = isAreaDetectionMode(preset.layer.detectionMode) ? preset.layer.detectionMode : "basicSight";
    const layer = normalizeLayer(
      {id: null, ...preset.layer},
      {generateId: true, fallbackDetectionMode: fallbackDetection}
    );
    if ( !isUsableLayer(layer) ) continue;
    presets.push({
      id: preset.id,
      label: localize(preset.label, preset.id),
      layer
    });
  }
  return presets;
}

/**
 * Return a layer definition for a preset id, or a custom layer.
 * @param {string} presetId
 * @returns {object}
 */
export function createLayerFromPreset(presetId) {
  const preset = getPresets().find(p => p.id === presetId);
  return createLayer(preset?.layer ?? {});
}
