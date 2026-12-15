import {
  getEffectiveAngle,
  getLayerRange,
  getUsableLayers,
  isWallsConstrained
} from "./layers.mjs";

const PATCH_MARK = Symbol.for("multi-vision.tokenPatches");

/** @type {null|typeof foundry.canvas.sources.PointVisionSource} */
let LayerVisionSource = null;

/**
 * Build the vision source subclass used for additional layers.
 * It is created lazily so that CONFIG.Canvas.visionSourceClass is already initialized and any
 * system or module replacement of that class is respected.
 */
function ensureLayerVisionSourceClass() {
  if ( LayerVisionSource ) return LayerVisionSource;
  const Base = CONFIG.Canvas?.visionSourceClass ?? foundry.canvas?.sources?.PointVisionSource;
  if ( !Base ) throw new Error("Multi-Vision: CONFIG.Canvas.visionSourceClass is not available.");

  LayerVisionSource = class MultiVisionSource extends Base {
    /** @override */
    static defaultData = {
      ...super.defaultData,
      ignoreThresholds: false
    };

    /** @override */
    _getPolygonConfiguration() {
      const config = super._getPolygonConfiguration();
      if ( this.data.ignoreThresholds ) config.useThreshold = false;
      return config;
    }
  };
  return LayerVisionSource;
}

/**
 * Mirrors Token##isUnreachableDragPreview so extra sources behave like the primary one during drags.
 * @param {Token} token
 * @returns {boolean}
 */
function isUnreachableDragPreview(token) {
  if ( !token.isPreview ) return false;
  const context = token.layer?._draggedToken?.mouseInteractionManager?.interactionData?.contexts?.[token.document.id];
  if ( !context ) return false;
  return (context.unreachableWaypoints?.length ?? 0) > 0;
}

/**
 * Build the data object for an additional layer's PointVisionSource.
 * @param {Token} token
 * @param {object} layer
 * @returns {object}
 */
export function buildLayerSourceData(token, layer) {
  const {x, y, elevation} = token.document.getVisionOrigin();
  const {level, rotation} = token.document;
  const visionMode = (layer.visionMode in (CONFIG.Canvas?.visionModes ?? {})) ? layer.visionMode : "basic";
  return {
    x, y, elevation, level, rotation,
    radius: token.getLightRadius(getLayerRange(layer)),
    lightRadius: 0,
    externalRadius: token.externalRadius,
    angle: getEffectiveAngle(layer),
    walls: isWallsConstrained(layer),
    rotation,
    contrast: layer.contrast,
    saturation: layer.saturation,
    brightness: layer.brightness,
    attenuation: layer.attenuation,
    visionMode,
    color: layer.color,
    preview: token.isPreview,
    disabled: isUnreachableDragPreview(token),
    // dnd5e blindsight ignores threshold walls (for example windows), so its rendered FOV must do the same.
    ignoreThresholds: layer.detectionMode === "blindsight"
  };
}

/**
 * @param {Token} token
 * @returns {Map<string, object>}
 */
function getLayerSources(token) {
  return token._mvVisionSources ??= new Map();
}

/**
 * Resolve the core (primary) vision source owned by the token, if any.
 * Never returns one of the additional layer sources.
 * @param {Token} token
 * @returns {object|null}
 */
function getPrimarySource(token) {
  // Additional layer sources are always tagged with _mvLayer; the primary source never is.
  const stored = token._mvPrimarySource;
  if ( stored && !stored._mvLayer ) return stored;
  token._mvPrimarySource = null;
  if ( token.vision && !token.vision._mvLayer ) {
    token._mvPrimarySource = token.vision;
    return token.vision;
  }
  return null;
}

/**
 * Destroy a vision source and deactivate its vision mode.
 * @param {object} source
 */
function destroyVisionSource(source) {
  if ( !source ) return;
  try {
    source.visionMode?.deactivate(source);
  }
  catch (error) {
    console.warn("Multi-Vision | Failed to deactivate vision mode", error);
  }
  source.destroy();
}

/**
 * Test whether a target token has any enabled additional vision layers.
 * @param {TokenDocument} document
 * @returns {boolean}
 */
export function hasAdditionalVision(document) {
  return getUsableLayers(document).length > 0;
}

/**
 * Install the Token placeable patches which maintain one primary vision source and one source per layer.
 */
export function installTokenPatches() {
  const TokenClass = foundry.canvas?.placeables?.Token;
  const proto = TokenClass?.prototype;
  if ( !proto || proto[PATCH_MARK] ) return;
  const Base = foundry.canvas.sources?.PointVisionSource ?? CONFIG.Canvas?.visionSourceClass;
  if ( !Base ) {
    console.error("Multi-Vision | Unable to install token patches: PointVisionSource is unavailable.");
    return;
  }

  /* -------------------------------------------- */
  /*  Vision source management                    */
  /* -------------------------------------------- */

  proto.initializeVisionSource = function initializeVisionSource({deleted = false} = {}) {
    if ( this.destroyed || ((this._preview?._previewType === "config") && !deleted) ) return;

    this._visionSourceVersion = (this._visionSourceVersion ?? 0) + 1;
    const isVisionSource = !deleted && this._isVisionSource();
    const extras = getLayerSources(this);
    const primary = getPrimarySource(this);
    const hadAny = !!primary || (extras.size > 0);
    const layers = isVisionSource ? getUsableLayers(this.document) : [];
    const desiredIds = new Set(layers.map(layer => layer.id));
    let primaryNow = null;
    let anySource = false;
    let changed = false;

    // 1. Primary core Sight source
    if ( isVisionSource && this.document.sight.enabled ) {
      let source = primary;
      if ( !source ) {
        source = new CONFIG.Canvas.visionSourceClass({sourceId: this.sourceId, object: this});
        this._mvPrimarySource = source;
        changed = true;
      }
      const blindedStates = this._getVisionBlindedStates();
      for ( const state in blindedStates ) source.blinded[state] = blindedStates[state];
      source.initialize(this._getVisionSourceData());
      source.add();
      primaryNow = source;
      anySource = true;
    }
    else if ( primary ) {
      destroyVisionSource(primary);
      if ( this._mvPrimarySource === primary ) this._mvPrimarySource = null;
      changed = true;
    }

    // 2. Remove additional sources whose layers were removed or disabled
    for ( const [id, source] of [...extras] ) {
      if ( desiredIds.has(id) ) continue;
      extras.delete(id);
      destroyVisionSource(source);
      changed = true;
    }

    // 3. Create or update one vision source per enabled additional layer
    if ( layers.length ) {
      const SourceClass = ensureLayerVisionSourceClass();
      for ( const layer of layers ) {
        let source = extras.get(layer.id);
        if ( !source ) {
          source = new SourceClass({sourceId: `${this.sourceId}.mv.${layer.id}`, object: this});
          extras.set(layer.id, source);
          changed = true;
        }
        source._mvLayer = layer;
        source._mvMode = {enabled: true, range: getLayerRange(layer)};
        const blindedStates = this._getVisionBlindedStates();
        for ( const state in blindedStates ) source.blinded[state] = blindedStates[state];
        source.initialize(buildLayerSourceData(this, layer));
        source.add();
        anySource = true;
      }
    }

    // 4. Keep token.vision pointing at a usable source for compatibility with core and other modules
    this.vision = primaryNow ?? extras.values().next().value ?? undefined;

    if ( anySource || hadAny || changed ) {
      canvas.perception.update({
        initializeVisionModes: true,
        refreshVision: true,
        refreshLighting: true
      });
    }
  };

  /* -------------------------------------------- */
  /*  Vision-related getters                      */
  /* -------------------------------------------- */

  const hasSightDescriptor = Object.getOwnPropertyDescriptor(proto, "hasSight");
  if ( hasSightDescriptor?.get ) {
    Object.defineProperty(proto, "hasSight", {
      configurable: true,
      enumerable: hasSightDescriptor.enumerable,
      get() {
        if ( hasSightDescriptor.get.call(this) ) return true;
        return hasAdditionalVision(this.document);
      }
    });
  }

  const limitedAngleDescriptor = Object.getOwnPropertyDescriptor(proto, "hasLimitedSourceAngle");
  if ( limitedAngleDescriptor?.get ) {
    Object.defineProperty(proto, "hasLimitedSourceAngle", {
      configurable: true,
      enumerable: limitedAngleDescriptor.enumerable,
      get() {
        if ( limitedAngleDescriptor.get.call(this) ) return true;
        const document = this.document;
        if ( !document ) return false;
        for ( const layer of getUsableLayers(document) ) {
          if ( getEffectiveAngle(layer) !== 360 ) return true;
        }
        return false;
      }
    });
  }

  const optimalRangeDescriptor = Object.getOwnPropertyDescriptor(proto, "optimalSightRange");
  if ( optimalRangeDescriptor?.get ) {
    Object.defineProperty(proto, "optimalSightRange", {
      configurable: true,
      enumerable: optimalRangeDescriptor.enumerable,
      get() {
        let range = 0;
        const document = this.document;
        if ( document?.sight?.enabled ) range = Math.max(range, Number(document.sight.range) || 0);
        for ( const layer of getUsableLayers(document) ) {
          range = Math.max(range, getLayerRange(layer));
        }
        const lightMode = document?.detectionModes?.lightPerception;
        let lightRadius = 0;
        if ( lightMode?.enabled && document?.light ) {
          lightRadius = Math.max(document.light.bright, document.light.dim);
          lightRadius = Math.min(lightRadius, lightMode.range);
        }
        return this.getLightRadius(Math.max(range, lightRadius));
      }
    });
  }

  proto[PATCH_MARK] = true;
}
