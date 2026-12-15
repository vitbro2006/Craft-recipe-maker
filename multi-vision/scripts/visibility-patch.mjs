import { MODULE_ID } from "./constants.mjs";

const PATCH_MARK = Symbol.for("multi-vision.visibilityPatch");

/**
 * A drop-in replacement for CanvasVisibility#testVisibility which understands layered vision sources.
 * Primary sources keep the exact core processing (basic sight, light perception, special detection modes).
 * Additional layer sources are tested only against their own detection mode and range, so a 360°
 * blindsight layer does not accidentally inherit the core 270° cone and vice versa.
 * @this {CanvasVisibility}
 * @param {Point|ElevatedPoint|Point[]|ElevatedPoint[]} points
 * @param {object} [options]
 * @returns {boolean}
 */
function testVisibility(points, options = {}) {
  const visionSources = canvas.effects.visionSources;

  // If no vision sources are present, visibility depends on the type of user
  if ( !visionSources.some(source => source.active) ) return game.user.isGM;

  // Prepare an array of test points depending on the requested tolerance
  if ( !Array.isArray(points) ) points = [points];
  const object = options.object ?? null;
  const config = this._createVisibilityTestConfig(points, options);

  // First test basic detection for light sources which specifically provide vision
  for ( const lightSource of canvas.effects.lightSources ) {
    if ( !lightSource.data.vision || !lightSource.active ) continue;
    const result = lightSource.testVisibility(config);
    if ( result === true ) return true;
  }

  // Get scene rect to test that some points are not detected into the padding
  const sceneRect = canvas.dimensions.sceneRect;
  const inBuffer = points.every(point => !sceneRect.contains(point.x, point.y));

  // Skip sources that are not both inside the scene or both inside the buffer
  const activeVisionSources = visionSources.filter(source => source.active
    && (inBuffer !== sceneRect.contains(source.x, source.y)));
  const modes = CONFIG.Canvas.detectionModes;
  const TokenClass = foundry.canvas.placeables.Token;
  const primarySources = activeVisionSources.filter(source => !source._mvLayer);
  const layerSources = activeVisionSources.filter(source => source._mvLayer);

  // Second test Basic Sight and Light Perception tests for primary vision sources
  for ( const visionSource of primarySources ) {
    if ( visionSource.isBlinded ) continue;
    const token = visionSource.object.document;
    const basicMode = token.detectionModes.basicSight;
    if ( basicMode ) {
      const result = modes.basicSight?.testVisibility(visionSource, basicMode, config);
      if ( result === true ) return true;
    }
    const lightMode = token.detectionModes.lightPerception;
    if ( lightMode ) {
      const result = modes.lightPerception?.testVisibility(visionSource, lightMode, config);
      if ( result === true ) return true;
    }
  }

  // Special detection modes of primary sources can only detect tokens
  if ( object instanceof TokenClass ) {
    for ( const visionSource of primarySources ) {
      if ( visionSource.isBlinded ) continue;
      const token = visionSource.object.document;
      for ( const [id, mode] of Object.entries(token.detectionModes) ) {
        if ( (id === "basicSight") || (id === "lightPerception") ) continue;
        const detectionMode = modes[id];
        if ( detectionMode?.testVisibility(visionSource, mode, config) === true ) {
          object.detectionFilter = detectionMode.constructor.getDetectionFilter();
          return true;
        }
      }
    }
  }

  // Additional vision layers: each source is tested with its own detection sense and range
  for ( const visionSource of layerSources ) {
    if ( visionSource.isBlinded ) continue;
    const layer = visionSource._mvLayer;
    const detectionMode = modes[layer.detectionMode];
    const mode = visionSource._mvMode;
    if ( !detectionMode || !mode ) continue;

    let result;
    if ( object instanceof TokenClass ) {
      // Token targets respect target-specific rules of the detection sense (for example tremorsense
      // cannot detect flying tokens), and special senses apply their outline/glow filter.
      result = detectionMode.testVisibility(visionSource, mode, config) === true;
      if ( result && (layer.detectionMode !== "basicSight") && (layer.detectionMode !== "lightPerception") ) {
        object.detectionFilter = detectionMode.constructor.getDetectionFilter();
      }
    }
    else {
      // Points, doors, and other non-token targets are visible wherever this layer's field of view
      // covers them. Testing geometry directly avoids target-type checks such as "tremorsense only
      // detects Tokens", which must not hide terrain, light, or doors inside the rendered FOV.
      result = config.tests.some(test => detectionMode._testPoint(visionSource, mode, object, test));
    }
    if ( result ) return true;
  }

  return false;
}

/**
 * Replace CanvasVisibility#testVisibility with the composite implementation.
 */
export function installVisibilityPatch() {
  const CanvasVisibilityClass = foundry.canvas?.groups?.CanvasVisibility
    ?? canvas?.visibility?.constructor;
  const proto = CanvasVisibilityClass?.prototype;
  if ( !proto ) {
    console.error("Multi-Vision | Unable to install visibility patch: CanvasVisibility is unavailable.");
    return;
  }
  if ( proto[PATCH_MARK] ) return;
  proto.testVisibility = testVisibility;
  proto[PATCH_MARK] = true;
}

/**
 * Combine lighting channel visibility across all active vision sources.
 * Core selects one "single" vision source to configure lighting channels and post-processing.
 * When a token has several layers with different vision modes (for example tremorsense + basic),
 * every active layer still needs its lighting channels available.
 * @param {CanvasVisibility} visibility
 */
function composeLightingVisibility(visibility) {
  const active = [...canvas.effects.visionSources].filter(source => source.active);
  if ( !active.some(source => source._mvLayer) ) return;

  const lv = visibility.lightingVisibility;
  const modes = active.map(source => source.visionMode).filter(Boolean);
  if ( !modes.length ) return;

  // VisionMode.LIGHTING_VISIBILITY: DISABLED=0, ENABLED=1, REQUIRED=2
  const DISABLED = 0;
  const REQUIRED = 2;

  for ( const mode of modes ) {
    const lighting = mode.lighting ?? {};
    for ( const channel of ["background", "illumination", "coloration", "darkness"] ) {
      const value = lighting[channel]?.visibility ?? DISABLED;
      lv[channel] = Math.max(lv[channel] ?? DISABLED, value);
    }
  }

  // Core forces the background shader when preferred and non-preferred vision modes are mixed
  const preferred = modes.some(mode => mode.vision?.preferred);
  const nonPreferred = modes.some(mode => !mode.vision?.preferred);
  if ( preferred && nonPreferred ) lv.background = Math.max(lv.background ?? DISABLED, REQUIRED);
  lv.any = (lv.background + lv.illumination + lv.coloration + lv.darkness) > DISABLED;
}

/**
 * Register the hook which composes lighting channels for multiple active vision modes.
 */
export function registerLightingCompositing() {
  Hooks.on("initializeVisionMode", visibility => {
    try {
      composeLightingVisibility(visibility);
    }
    catch (error) {
      console.error(`${MODULE_ID} | Failed to compose lighting visibility`, error);
    }
  });
}
