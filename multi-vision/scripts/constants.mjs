export const MODULE_ID = "multi-vision";
export const FLAG_KEY = "layers";
export const FLAG_PATH = `flags.${MODULE_ID}.${FLAG_KEY}`;
export const LAYER_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** Detection modes which only extend another sense and never create their own field of view. */
export const NON_AREA_DETECTION_MODES = new Set(["lightPerception", "seeInvisibility", "senseInvisibility"]);

/** Default range (in grid units) used when a layer is created from scratch. */
export const DEFAULT_RANGE = 60;

/** Style fallback when a vision mode does not provide a default for a field. */
export const BASE_STYLE_DEFAULTS = Object.freeze({
  color: null,
  attenuation: 0.1,
  brightness: 0,
  saturation: 0,
  contrast: 0
});

/** Style fields clamped to their valid numeric ranges. */
export const STYLE_LIMITS = Object.freeze({
  attenuation: {min: 0, max: 1, step: 0.05},
  brightness: {min: -1, max: 1, step: 0.05},
  saturation: {min: -1, max: 1, step: 0.05},
  contrast: {min: -1, max: 1, step: 0.05}
});

/** Definitions of presets shown in the Token Configuration UI. */
export const PRESET_DEFINITIONS = Object.freeze([
  {
    id: "blindsight",
    label: "MULTIVISION.Presets.Blindsight",
    requires: {detection: "blindsight"},
    layer: {detectionMode: "blindsight", visionMode: "basic", range: 30, angle: 360}
  },
  {
    id: "normal270",
    label: "MULTIVISION.Presets.Normal270",
    requires: {detection: "basicSight", vision: "basic"},
    layer: {detectionMode: "basicSight", visionMode: "basic", range: 60, angle: 270}
  },
  {
    id: "darkvision",
    label: "MULTIVISION.Presets.Darkvision",
    requires: {detection: "basicSight", vision: "darkvision"},
    layer: {detectionMode: "basicSight", visionMode: "darkvision", range: 60, angle: 360}
  },
  {
    id: "tremorsense",
    label: "MULTIVISION.Presets.Tremorsense",
    requires: {detection: "feelTremor", vision: "tremorsense"},
    layer: {detectionMode: "feelTremor", visionMode: "tremorsense", range: 30, angle: 360}
  },
  {
    id: "senseAll",
    label: "MULTIVISION.Presets.SenseAll",
    requires: {detection: "senseAll"},
    layer: {detectionMode: "senseAll", visionMode: "basic", range: 30, angle: 360}
  },
  {
    id: "custom",
    label: "MULTIVISION.Presets.Custom",
    layer: {detectionMode: "basicSight", visionMode: "basic", range: 60, angle: 360}
  }
]);
