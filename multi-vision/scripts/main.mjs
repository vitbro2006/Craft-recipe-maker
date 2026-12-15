import { FLAG_KEY, MODULE_ID } from "./constants.mjs";
import { registerConfigUI } from "./config-ui.mjs";
import {
  createLayer,
  createLayerFromPreset,
  getPresets,
  getStoredLayers,
  localize,
  normalizeLayer
} from "./layers.mjs";
import { hasAdditionalVision, installTokenPatches } from "./token-patches.mjs";
import { installVisibilityPatch, registerLightingCompositing } from "./visibility-patch.mjs";

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

/**
 * Normalize a user-provided layer list, ensuring every layer has a unique id.
 * @param {object[]} layers
 * @returns {object[]}
 */
function sanitizeLayerList(layers) {
  if ( !Array.isArray(layers) ) {
    throw new Error(localize("MULTIVISION.Errors.LayersNotArray", "Multi-Vision: the layer list must be an array."));
  }
  const seen = new Set();
  return layers.map(raw => {
    let layer = normalizeLayer(raw);
    if ( seen.has(layer.id) ) layer = normalizeLayer({...layer, id: null});
    seen.add(layer.id);
    return layer;
  });
}

/**
 * Update the Multi-Vision layers stored on a TokenDocument, PrototypeToken or Actor.
 * @param {TokenDocument|PrototypeToken|Actor} document
 * @param {object[]} layers
 * @returns {Promise<object>}
 */
async function setLayers(document, layers) {
  if ( !document ) {
    throw new Error(localize("MULTIVISION.Errors.NoDocument", "Multi-Vision: no token or actor document was provided."));
  }
  const normalized = sanitizeLayerList(layers);
  const flags = {[MODULE_ID]: {[FLAG_KEY]: normalized}};

  if ( document.documentName === "Actor" ) {
    return document.update({prototypeToken: {flags}});
  }

  // PrototypeToken data model (belongs to an Actor)
  if ( document.documentName === "PrototypeToken" || document.parent?.documentName === "Actor" ) {
    const actor = document.parent ?? document.actor;
    if ( !actor ) {
      throw new Error(localize("MULTIVISION.Errors.NoDocument", "Multi-Vision: no token or actor document was provided."));
    }
    return actor.update({prototypeToken: {flags}});
  }

  return document.update({flags});
}

/**
 * Add one layer to a token document.
 * @param {object} document
 * @param {object} [layer]
 * @returns {Promise<object>}
 */
async function addLayer(document, layer = {}) {
  const layers = getStoredLayers(document);
  layers.push(createLayer(layer));
  return setLayers(document, layers);
}

/**
 * Remove a layer by id.
 * @param {object} document
 * @param {string} layerId
 * @returns {Promise<object>}
 */
async function removeLayer(document, layerId) {
  return setLayers(document, getStoredLayers(document).filter(layer => layer.id !== layerId));
}

/**
 * Remove every additional vision layer.
 * @param {object} document
 * @returns {Promise<object>}
 */
async function clearLayers(document) {
  return setLayers(document, []);
}

const api = {
  getLayers: document => getStoredLayers(document),
  setLayers,
  addLayer,
  removeLayer,
  clearLayers,
  createLayer,
  createLayerFromPreset,
  getPresets,
  getActiveLayers: document => getStoredLayers(document).filter(layer => layer.enabled),
  hasAdditionalVision
};

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

let bootstrapped = false;

/**
 * Install all runtime integrations. Safe to call more than once.
 */
export function bootstrap() {
  // Re-assert patches in case another package replaced a prototype between init and ready
  installTokenPatches();
  installVisibilityPatch();

  const module = globalThis.game?.modules?.get(MODULE_ID);
  if ( module ) module.api = api;

  if ( bootstrapped ) return;
  bootstrapped = true;

  registerLightingCompositing();
  registerConfigUI();

  Hooks.on("updateToken", (document, changes) => {
    if ( !foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) ) return;
    try {
      document.object?.initializeSources();
    }
    catch (error) {
      console.error("Multi-Vision | Failed to refresh token vision after layer update", error);
    }
  });

  // Support hot-loading the module into an already running world (development convenience)
  if ( globalThis.canvas?.ready ) {
    try {
      for ( const token of canvas.tokens?.placeables ?? [] ) token.initializeVisionSource?.();
      canvas.perception?.update({initializeVisionModes: true, refreshVision: true, refreshLighting: true});
    }
    catch (error) {
      console.error("Multi-Vision | Failed to initialize vision sources after hot-load", error);
    }
  }
}

Hooks.once("init", () => {
  // Install canvas prototypes before the first canvas is drawn
  installTokenPatches();
  installVisibilityPatch();
});

Hooks.once("ready", bootstrap);

// Expose early so macros and tests can use the API even before the ready hook runs
globalThis[MODULE_ID] = Object.assign(globalThis[MODULE_ID] ?? {}, {api, bootstrap});

// Hot-load support: if this module is imported after the ready hook has already fired, bootstrap immediately.
if ( globalThis.game?.ready ) bootstrap();
