import { FLAG_KEY, MODULE_ID, STYLE_LIMITS } from "./constants.mjs";
import {
  createLayer,
  createLayerFromPreset,
  getAreaDetectionModes,
  getPresets,
  getSelectableVisionModes,
  getStoredLayers,
  getVisionModeDefaults,
  localize,
  normalizeLayer,
  normalizeRange,
  resolveDetectionMode,
  resolveVisionMode,
  sanitizeColor
} from "./layers.mjs";

const FORM_PATCH_MARK = Symbol.for("multi-vision.formPatch");

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

/**
 * Escape a value for safe inclusion in an HTML attribute or text node.
 * @param {*} value
 * @returns {string}
 */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

/**
 * Deep-clone layer data into plain objects.
 * @param {object[]} layers
 * @returns {object[]}
 */
function cloneLayers(layers) {
  return (layers ?? []).map(layer => ({...layer}));
}

/**
 * Get the grid units label for the current token or scene.
 * @param {object} app
 * @returns {string}
 */
function getGridUnits(app) {
  return app.token?.parent?.grid?.units
    || globalThis.canvas?.scene?.grid?.units
    || localize("MEASUREMENT.GridUnits", "units");
}

/* -------------------------------------------- */
/*  App <-> layer state                         */
/* -------------------------------------------- */

/**
 * Read the layers currently represented by an application's preview token.
 * @param {object} app
 * @returns {object[]}
 */
function readAppLayers(app) {
  const token = app.token ?? app.document;
  return getStoredLayers(token).map(layer => normalizeLayer(layer));
}

/**
 * Apply layers to the application preview so the canvas preview updates live.
 * @param {object} app
 * @param {object[]} layers
 */
function applyPreviewLayers(app, layers) {
  app._mvLayers = layers;
  try {
    app._previewChanges({flags: {[MODULE_ID]: {[FLAG_KEY]: layers}}});
  }
  catch (error) {
    console.error("Multi-Vision | Failed to update token preview", error);
  }
}

/**
 * Commit layers to the app state and preview. Optionally re-render the Vision tab.
 * @param {object} app
 * @param {object[]} layers
 * @param {object} [options]
 * @param {boolean} [options.rerender=false]
 * @returns {Promise<void>}
 */
async function commitLayers(app, layers, {rerender = false} = {}) {
  const normalized = layers.map(layer => normalizeLayer(layer));
  applyPreviewLayers(app, normalized);
  if ( !rerender ) return;
  await app.render({parts: ["vision"]});
  // Partial renders do not always trigger the application render hook; make sure the UI exists.
  ensureVisionFieldset(app);
}

/* -------------------------------------------- */
/*  Markup builders                             */
/* -------------------------------------------- */

/**
 * Render a layer card.
 * @param {object} layer
 * @param {object} context
 * @param {string} context.gridUnits
 * @returns {string}
 */
function renderLayerCard(layer, {gridUnits}) {
  const detectionModes = getAreaDetectionModes();
  const visionModes = getSelectableVisionModes();
  const mode = CONFIG.Canvas.detectionModes[layer.detectionMode] ?? {};
  const angleDisabled = mode.angle === false;
  const styleDefaults = getVisionModeDefaults(layer.visionMode);
  const styleDirty = (layer.color !== styleDefaults.color)
    || ["attenuation", "brightness", "saturation", "contrast"].some(key => layer[key] !== styleDefaults[key]);

  const constraints = [
    angleDisabled
      ? localize("MULTIVISION.ConstraintAngleFree", "360° field of view")
      : localize("MULTIVISION.ConstraintAngle", "angle-constrained"),
    (mode.walls === false)
      ? localize("MULTIVISION.ConstraintWallsIgnored", "ignores walls")
      : localize("MULTIVISION.ConstraintWalls", "blocked by walls")
  ].join(" · ");

  const detectionOptions = detectionModes.map(option => (
    `<option value="${esc(option.id)}" ${option.id === layer.detectionMode ? "selected" : ""}>${esc(option.label)}</option>`
  )).join("");
  const visionOptions = visionModes.map(option => (
    `<option value="${esc(option.id)}" ${option.id === layer.visionMode ? "selected" : ""}>${esc(option.label)}</option>`
  )).join("");

  const angleValue = angleDisabled ? 360 : layer.angle;
  const rangeValue = layer.range === null ? "" : layer.range;
  const colorValue = layer.color ?? "";
  const colorPickerValue = layer.color ?? "#ffffff";

  const styleFields = Object.entries(STYLE_LIMITS).map(([key, limits]) => {
    const labelKey = key.charAt(0).toUpperCase() + key.slice(1);
    return `<label class="mv-field">
      <span>${esc(localize(`MULTIVISION.${labelKey}`, labelKey))}</span>
      <input type="number" data-mv-field="${key}" min="${limits.min}" max="${limits.max}" step="${limits.step}" value="${esc(layer[key])}">
    </label>`;
  }).join("");

  const effectiveAngleHint = angleDisabled
    ? `<span class="mv-note">${esc(localize("MULTIVISION.EffectiveAngle360", "This sense always has a 360° field of view, so the angle is ignored."))}</span>`
    : "";
  const infiniteHint = `<span class="mv-note">${esc(localize("MULTIVISION.RangeInfiniteHint", "Leave range empty for unlimited range (∞)."))}</span>`;

  return `<div class="mv-layer" data-mv-id="${esc(layer.id)}">
    <div class="mv-layer-head">
      <label class="mv-toggle" data-tooltip="${esc(localize("MULTIVISION.Enabled", "Enabled"))}">
        <input type="checkbox" data-mv-field="enabled" ${layer.enabled ? "checked" : ""}>
        <span>${esc(localize("MULTIVISION.Enabled", "Enabled"))}</span>
      </label>
      <input class="mv-label" type="text" data-mv-field="label" maxlength="80"
             placeholder="${esc(localize("MULTIVISION.LabelPlaceholder", "Name (optional)"))}" value="${esc(layer.label)}"
             aria-label="${esc(localize("MULTIVISION.Label", "Name"))}">
      <button type="button" class="mv-icon-btn" data-mv-action="duplicate"
              data-tooltip="${esc(localize("MULTIVISION.Duplicate", "Duplicate vision type"))}"
              aria-label="${esc(localize("MULTIVISION.Duplicate", "Duplicate vision type"))}">
        <i class="fa-solid fa-copy"></i>
      </button>
      <button type="button" class="mv-icon-btn mv-remove" data-mv-action="remove"
              data-tooltip="${esc(localize("MULTIVISION.Remove", "Remove vision type"))}"
              aria-label="${esc(localize("MULTIVISION.Remove", "Remove vision type"))}">
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>

    <div class="mv-grid">
      <label class="mv-field mv-field-sense">
        <span>${esc(localize("MULTIVISION.DetectionMode", "Detection sense"))}</span>
        <select data-mv-field="detectionMode">${detectionOptions}</select>
      </label>
      <label class="mv-field mv-field-vision">
        <span>${esc(localize("MULTIVISION.VisionMode", "Display mode"))}</span>
        <select data-mv-field="visionMode">${visionOptions}</select>
      </label>
      <label class="mv-field">
        <span>${esc(localize("MULTIVISION.Range", "Range"))} <span class="units">(${esc(gridUnits)})</span></span>
        <input type="number" data-mv-field="range" min="0" step="any" placeholder="∞"
               value="${esc(rangeValue)}" title="${esc(localize("MULTIVISION.RangeInfiniteHint", ""))}">
      </label>
      <label class="mv-field">
        <span>${esc(localize("MULTIVISION.AngleShort", "Angle (°)"))}</span>
        <input type="number" data-mv-field="angle" min="0" max="360" step="any"
               value="${esc(angleValue)}" ${angleDisabled ? "disabled" : ""}>
      </label>
    </div>

    <p class="mv-layer-hint"><i class="fa-solid fa-circle-info"></i> ${esc(constraints)}${effectiveAngleHint ? ` ${effectiveAngleHint}` : ""}</p>
    <p class="mv-layer-hint mv-range-hint">${infiniteHint}</p>

    <details class="mv-style" ${styleDirty ? "open" : ""}>
      <summary>${esc(localize("MULTIVISION.Style", "Appearance"))}</summary>
      <div class="mv-style-grid">
        <label class="mv-field mv-field-color">
          <span>${esc(localize("MULTIVISION.Color", "Color"))}</span>
          <span class="mv-color-wrap">
            <input type="text" data-mv-field="color" maxlength="7" placeholder="${esc(localize("MULTIVISION.ColorPlaceholder", "No color"))}" value="${esc(colorValue)}">
            <input type="color" data-mv-field="color" value="${esc(colorPickerValue)}" aria-label="${esc(localize("MULTIVISION.Color", "Color"))}">
          </span>
        </label>
        ${styleFields}
      </div>
    </details>
  </div>`;
}

/**
 * Build the full Multi-Vision fieldset markup.
 * @param {object} app
 * @returns {string}
 */
function renderFieldsetMarkup(app) {
  const layers = app._mvLayers ?? readAppLayers(app);
  app._mvLayers = layers;
  const gridUnits = getGridUnits(app);
  const presets = getPresets();
  const presetOptions = presets.map(preset => (
    `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`
  )).join("");

  const layersHtml = layers.length
    ? layers.map(layer => renderLayerCard(layer, {gridUnits})).join("")
    : `<p class="mv-empty">${esc(localize("MULTIVISION.Empty", "No additional vision types configured."))}</p>`;

  return `<fieldset class="mv-fieldset" data-mv-root>
    <legend>${esc(localize("MULTIVISION.Title", "Additional Vision Types"))}</legend>
    <p class="mv-intro">${esc(localize("MULTIVISION.Intro", ""))}</p>
    <div class="mv-layers">${layersHtml}</div>
    <div class="mv-add-row">
      <select data-mv-preset aria-label="${esc(localize("MULTIVISION.AddPreset", "New vision type"))}">${presetOptions}</select>
      <button type="button" class="mv-add-btn" data-mv-action="add">
        <i class="fa-solid fa-plus"></i> ${esc(localize("MULTIVISION.Add", "Add"))}
      </button>
    </div>
  </fieldset>`;
}

/* -------------------------------------------- */
/*  Event handling                              */
/* -------------------------------------------- */

/**
 * Handle changes to inputs inside the injected fieldset.
 * @param {object} app
 * @param {Event} event
 * @returns {Promise<void>|void}
 */
function onFieldsetChange(app, event) {
  const target = event.target;
  const field = target?.dataset?.mvField;
  if ( !field ) return;

  const layerElement = target.closest(".mv-layer");
  const id = layerElement?.dataset?.mvId;
  if ( !layerElement || !id ) return;

  const layers = cloneLayers(app._mvLayers ?? readAppLayers(app));
  const index = layers.findIndex(layer => layer.id === id);
  if ( index < 0 ) return;

  const layer = {...layers[index]};
  let rerender = false;

  switch ( field ) {
    case "enabled":
      layer.enabled = target.checked;
      break;
    case "label":
      layer.label = target.value;
      break;
    case "detectionMode":
      layer.detectionMode = resolveDetectionMode(target.value);
      if ( CONFIG.Canvas.detectionModes[layer.detectionMode]?.angle === false ) layer.angle = 360;
      rerender = true;
      break;
    case "visionMode":
      layer.visionMode = resolveVisionMode(target.value);
      Object.assign(layer, getVisionModeDefaults(layer.visionMode));
      rerender = true;
      break;
    case "range":
      layer.range = normalizeRange(target.value);
      break;
    case "angle":
      layer.angle = (target.value === "") ? 360 : Number(target.value);
      break;
    case "color": {
      const color = sanitizeColor(target.value);
      layer.color = color;
      const wrap = target.closest(".mv-color-wrap");
      if ( wrap ) {
        for ( const input of wrap.querySelectorAll('[data-mv-field="color"]') ) {
          if ( input === target ) continue;
          input.value = (input.type === "color") ? (color ?? "#ffffff") : (color ?? "");
        }
      }
      break;
    }
    default:
      if ( field in STYLE_LIMITS ) {
        const limits = STYLE_LIMITS[field];
        const value = Number(target.value);
        layer[field] = Number.isFinite(value)
          ? Math.clamp(value, limits.min, limits.max)
          : getVisionModeDefaults(layer.visionMode)[field];
      }
      break;
  }

  layers[index] = normalizeLayer(layer);
  return commitLayers(app, layers, {rerender});
}

/**
 * Handle click actions inside the injected fieldset.
 * @param {object} app
 * @param {HTMLFieldSetElement} fieldset
 * @param {Event} event
 * @returns {Promise<void>|void}
 */
function onFieldsetClick(app, fieldset, event) {
  const button = event.target.closest("[data-mv-action]");
  if ( !button ) return;
  const action = button.dataset.mvAction;
  const layers = cloneLayers(app._mvLayers ?? readAppLayers(app));

  if ( action === "add" ) {
    const presetId = fieldset.querySelector("[data-mv-preset]")?.value;
    layers.push(createLayerFromPreset(presetId));
    return commitLayers(app, layers, {rerender: true});
  }

  const layerElement = button.closest(".mv-layer");
  const id = layerElement?.dataset?.mvId;
  const index = layers.findIndex(layer => layer.id === id);
  if ( index < 0 ) return;

  if ( action === "remove" ) {
    layers.splice(index, 1);
    return commitLayers(app, layers, {rerender: true});
  }

  if ( action === "duplicate" ) {
    const duplicate = createLayer({...layers[index], id: null});
    layers.splice(index + 1, 0, duplicate);
    return commitLayers(app, layers, {rerender: true});
  }
}

/* -------------------------------------------- */
/*  DOM injection                               */
/* -------------------------------------------- */

/**
 * Inject the Multi-Vision fieldset into the Vision tab of a TokenConfig or PrototypeTokenConfig.
 * @param {object} app
 * @param {HTMLElement} visionTab
 */
function injectVisionFieldset(app, visionTab) {
  if ( visionTab.querySelector("[data-mv-root]") ) return;
  app._mvLayers = readAppLayers(app);

  const template = document.createElement("template");
  template.innerHTML = renderFieldsetMarkup(app).trim();
  const fieldset = template.content.firstElementChild;
  if ( !fieldset ) return;

  fieldset.addEventListener("change", event => {
    Promise.resolve(onFieldsetChange(app, event)).catch(error => {
      console.error("Multi-Vision | Failed to apply vision layer change", error);
    });
  });
  fieldset.addEventListener("click", event => {
    Promise.resolve(onFieldsetClick(app, fieldset, event)).catch(error => {
      console.error("Multi-Vision | Failed to handle vision layer action", error);
    });
  });

  // Place the new section before the final "Advanced" fieldset of core's Vision tab
  const fieldsets = [...visionTab.querySelectorAll(":scope > fieldset")];
  const lastFieldset = fieldsets.at(-1);
  if ( lastFieldset ) lastFieldset.before(fieldset);
  else visionTab.append(fieldset);
}

/**
 * Locate the Vision tab and inject the fieldset if needed.
 * @param {object} app
 */
function ensureVisionFieldset(app) {
  const root = app?.element;
  if ( !root ) return;
  const visionTab = root.matches?.('.tab[data-tab="vision"]')
    ? root
    : root.querySelector?.('.tab[data-tab="vision"]');
  if ( !visionTab ) return;
  injectVisionFieldset(app, visionTab);
}

/**
 * ApplicationV2 render hook for TokenConfig and PrototypeTokenConfig.
 * @param {object} app
 * @param {HTMLElement|{0: HTMLElement}} element
 */
function onRenderTokenConfig(app, element) {
  try {
    const root = (element instanceof HTMLElement) ? element : (element?.[0] ?? app?.element);
    const visionTab = root?.matches?.('.tab[data-tab="vision"]')
      ? root
      : (root?.querySelector?.('.tab[data-tab="vision"]') ?? app?.element?.querySelector?.('.tab[data-tab="vision"]'));
    if ( !visionTab ) return;
    injectVisionFieldset(app, visionTab);
  }
  catch (error) {
    console.error("Multi-Vision | Failed to inject Token Configuration UI", error);
  }
}

/* -------------------------------------------- */
/*  Form submission                             */
/* -------------------------------------------- */

/**
 * Collect the layer array which should be persisted with the form submission.
 * @param {object} app
 * @returns {object[]}
 */
function collectLayersForSubmit(app) {
  const source = Array.isArray(app._mvLayers) ? app._mvLayers : readAppLayers(app);
  return source.map(layer => normalizeLayer(layer));
}

/**
 * Patch a token configuration base class so submitted data always contains the module flags.
 * @param {Function} ConfigClass
 */
function patchConfigFormClass(ConfigClass) {
  const proto = ConfigClass?.prototype;
  if ( !proto || (typeof proto._processFormData !== "function") ) return;
  const original = proto._processFormData;
  if ( original[FORM_PATCH_MARK] ) return;

  const wrapped = function _processFormData(event, form, formData) {
    const submitData = original.call(this, event, form, formData);
    try {
      submitData.flags ??= {};
      submitData.flags[MODULE_ID] = {
        ...(submitData.flags[MODULE_ID] ?? {}),
        [FLAG_KEY]: collectLayersForSubmit(this)
      };
    }
    catch (error) {
      console.error("Multi-Vision | Failed to attach vision layers to form data", error);
    }
    return submitData;
  };
  wrapped[FORM_PATCH_MARK] = true;
  proto._processFormData = wrapped;
}

/**
 * Register the configuration UI hooks and form patches.
 */
export function registerConfigUI() {
  const sheets = foundry.applications?.sheets;
  patchConfigFormClass(sheets?.TokenConfig);
  patchConfigFormClass(sheets?.PrototypeTokenConfig);

  Hooks.on("renderTokenConfig", onRenderTokenConfig);
  Hooks.on("renderPrototypeTokenConfig", onRenderTokenConfig);

  // Expose a tiny helper for tests and macros
  globalThis[MODULE_ID] = Object.assign(globalThis[MODULE_ID] ?? {}, {
    ensureVisionFieldset
  });
}
