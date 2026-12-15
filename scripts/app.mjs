import { DEFAULT_IMG, MODULE_ID } from "./constants.mjs";
import { craftBlueprint } from "./crafting.mjs";
import { makeItemRef, resolveDropData, sameItemRef } from "./items.mjs";
import { createRecipeDocuments, removeRecipeDocuments } from "./recipe.mjs?v=4";
import { getSkillLabel, getSkillOptions } from "./skills.mjs";
import {
  createBlueprint,
  getBlueprints,
  removeBlueprint,
  saveBlueprint
} from "./store.mjs";

const { ApplicationV2, DialogV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { DragDrop } = foundry.applications.ux;

/**
 * Позволяет описывать действия статически, а выполнять их как методы приложения.
 * @param {string} method
 * @returns {Function}
 */
const action = method => function(event, target) {
  return this[method]?.(event, target);
};

export class CraftBlueprintsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "craft-blueprints",
    classes: ["craft-blueprints"],
    tag: "div",
    window: {
      title: "CRAFTBLUEPRINTS.Window.Title",
      icon: "fa-solid fa-hammer",
      resizable: true
    },
    position: {
      width: 900,
      height: 680
    },
    actions: {
      create: action("onCreate"),
      select: action("onSelect"),
      delete: action("onDelete"),
      duplicate: action("onDuplicate"),
      craft: action("onCraft"),
      recipe: action("onCreateRecipe"),
      clearResult: action("onClearResult"),
      removeTool: action("onRemoveTool"),
      removeMaterial: action("onRemoveMaterial"),
      refresh: action("onRefresh")
    }
  };

  static PARTS = {
    body: {
      template: `modules/${MODULE_ID}/templates/blueprints.hbs`
    }
  };

  /** @type {string|null} */
  blueprintId = null;

  /** @type {string|null} */
  actorUuid = null;

  /** @type {object|null} */
  #current = null;

  /** @type {DragDrop|null} */
  #dragDrop = null;

  /** @type {Promise<object|null>} Очередь синхронизации предмета-рецепта. */
  #recipeSync = Promise.resolve(null);

  /**
   * Текущий редактируемый чертёж.
   * @returns {object|null}
   */
  get blueprint() {
    return this.#current;
  }

  /** @override */
  async _prepareContext(options) {
    const all = getBlueprints();

    if ( this.blueprintId && !all.some(blueprint => blueprint.id === this.blueprintId) ) {
      this.blueprintId = null;
    }
    if ( !this.blueprintId ) this.blueprintId = all[0]?.id ?? null;
    this.#current = all.find(blueprint => blueprint.id === this.blueprintId) ?? null;

    const skills = getSkillOptions().map(skill => ({ key: skill.key, label: skill.label }));

    const actorGroups = this.#collectActorGroups();
    const actors = actorGroups.flatMap(group => group.actors);
    if ( !this.actorUuid || !actors.some(actor => actor.uuid === this.actorUuid) ) {
      this.actorUuid = actors.find(actor => actor.controlled)?.uuid ?? actors[0]?.uuid ?? null;
    }
    for ( const group of actorGroups ) {
      for ( const actor of group.actors ) actor.selected = actor.uuid === this.actorUuid;
    }

    const blueprints = all.map(blueprint => ({
      id: blueprint.id,
      name: blueprint.name || blueprint.result?.name || "Без названия",
      img: blueprint.result?.img || blueprint.img || DEFAULT_IMG,
      dc: blueprint.dc,
      skillLabel: getSkillLabel(blueprint.skill),
      selected: blueprint.id === this.blueprintId
    }));

    return {
      isGM: game.user.isGM,
      blueprints,
      blueprint: this.#current,
      skills,
      actorGroups,
      hasActors: actors.length > 0
    };
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.addEventListener("change", this.#onChange.bind(this));

    this.#dragDrop = new DragDrop({
      dropSelector: ".cb-drop",
      callbacks: {
        dragover: this.#onDragOver.bind(this),
        dragenter: this.#onDragEnter.bind(this),
        dragleave: this.#onDragLeave.bind(this),
        drop: this.#onDrop.bind(this)
      }
    });
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#dragDrop?.bind(this.element);
  }

  /* -------------------------------------------- */
  /*  Действия                                    */
  /* -------------------------------------------- */

  async onCreate() {
    if ( !game.user.isGM ) return;
    const blueprint = await saveBlueprint(createBlueprint());
    this.blueprintId = blueprint.id;
    this.render();
  }

  onSelect(event, target) {
    const id = target.dataset.id;
    if ( !id || id === this.blueprintId ) return;
    this.blueprintId = id;
    this.render();
  }

  async onDuplicate() {
    if ( !game.user.isGM || !this.#current ) return;

    const copy = foundry.utils.deepClone(this.#current);
    copy.id = `bp_${foundry.utils.randomID()}`;
    copy.name = `${copy.name || copy.result?.name || "Чертёж"} (копия)`;
    copy.createdAt = Date.now();

    const saved = await saveBlueprint(copy);
    this.blueprintId = saved.id;
    await this.#syncRecipe();
    this.render();
  }

  async onDelete() {
    if ( !game.user.isGM || !this.#current ) return;

    const name = this.#current.name || this.#current.result?.name || "Без названия";
    const confirmed = await DialogV2.confirm({
      window: { title: "Удалить чертёж?" },
      content: `<p>Удалить чертёж «<strong>${foundry.utils.escapeHTML(name)}</strong>»?</p>
                <p>Связанные предметы-рецепты и макросы крафта тоже будут удалены.</p>`
    });
    if ( !confirmed ) return;

    const blueprintId = this.#current.id;
    await removeBlueprint(blueprintId);
    try {
      await removeRecipeDocuments(blueprintId);
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось удалить предмет-рецепт`, error);
    }
    this.blueprintId = null;
    this.#current = null;
    this.render();
  }

  async onCraft() {
    if ( !this.#current ) return;
    const actor = await this.#resolveActor();
    if ( !actor ) {
      ui.notifications.warn("Крафт: выберите токен или актёра в верхней панели.");
      return;
    }
    await craftBlueprint(this.#current, actor);
  }

  /**
   * Явно создаёт (или обновляет) предмет-рецепт, макрос крафта и копию рецепта
   * у выбранного актёра. Обычно рецепт уже создан автоматически при сохранении
   * чертежа — кнопка нужна, чтобы скопировать рецепт другому токену.
   * @returns {Promise<void>}
   */
  async onCreateRecipe() {
    await this.#syncRecipe({ explicit: true });
  }

  onClearResult() {
    if ( !game.user.isGM || !this.#current ) return;
    this.#current.result = null;
    this.#saveAndRender();
  }

  onRemoveTool(event, target) {
    if ( !game.user.isGM || !this.#current ) return;
    const uuid = target.dataset.uuid;
    this.#current.tools = this.#current.tools.filter(tool =>
      tool.uuid !== uuid && tool.sourceUuid !== uuid
    );
    this.#saveAndRender();
  }

  onRemoveMaterial(event, target) {
    if ( !game.user.isGM || !this.#current ) return;
    const index = Number(target.dataset.index);
    if ( !Number.isInteger(index) ) return;
    this.#current.materials.splice(index, 1);
    this.#saveAndRender();
  }

  onRefresh() {
    this.render();
  }

  /* -------------------------------------------- */
  /*  Поля и drag & drop                          */
  /* -------------------------------------------- */

  #onChange(event) {
    const element = event.target;
    if ( !element?.dataset ) return;

    if ( element.dataset.role === "actor" ) {
      this.actorUuid = element.value || null;
      return;
    }

    if ( !game.user.isGM || !this.#current ) return;

    if ( element.dataset.materialIndex !== undefined ) {
      const index = Number(element.dataset.materialIndex);
      const material = this.#current.materials[index];
      if ( !material ) return;
      material.quantity = Math.max(1, Math.floor(Number(element.value) || 1));
      this.#saveAndRender(false);
      return;
    }

    const field = element.dataset.field;
    if ( !field ) return;

    switch ( field ) {
      case "name":
        this.#current.name = element.value.trim();
        break;
      case "dc":
        this.#current.dc = Math.max(0, Math.round(Number(element.value) || 0));
        break;
      case "skill":
        this.#current.skill = element.value;
        break;
      case "description":
        this.#current.description = element.value;
        break;
      case "resultQuantity":
        if ( this.#current.result ) {
          this.#current.result.quantity = Math.max(1, Math.floor(Number(element.value) || 1));
        }
        break;
    }

    const needsRender = ["name", "dc", "skill", "resultQuantity"].includes(field);
    this.#saveAndRender(needsRender);
  }

  async #onDrop(event) {
    const zone = event.target?.closest?.(".cb-drop");
    if ( !zone ) return;
    zone.classList.remove("dragover");

    if ( !game.user.isGM || !this.#current ) return;

    const raw = event.dataTransfer?.getData("text/plain");
    if ( !raw ) return;

    let data;
    try {
      data = JSON.parse(raw);
    }
    catch {
      return;
    }

    try {
      const document = await resolveDropData(data);
      if ( document?.documentName !== "Item" ) {
        ui.notifications.warn("Крафт: перетащите предмет из каталога предметов.");
        return;
      }

      const ref = makeItemRef(document);
      const kind = zone.dataset.drop;

      if ( kind === "tools" ) {
        if ( !this.#current.tools.some(tool => sameItemRef(tool, ref)) ) {
          this.#current.tools.push(ref);
        }
      }
      else if ( kind === "materials" ) {
        const existing = this.#current.materials.find(material => sameItemRef(material, ref));
        if ( existing ) existing.quantity = Math.max(1, Number(existing.quantity) || 1) + 1;
        else this.#current.materials.push({ ...ref, quantity: 1 });
      }
      else if ( kind === "result" ) {
        this.#current.result = {
          ...ref,
          quantity: Math.max(1, Number(this.#current.result?.quantity) || 1)
        };
        this.#current.img = ref.img || this.#current.img;
        if ( !this.#current.name || this.#current.name === "Новый чертёж" ) {
          this.#current.name = ref.name;
        }
      }
      else {
        return;
      }

      await this.#saveAndRender();
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось добавить предмет в чертёж`, error);
      ui.notifications.error("Крафт: не удалось добавить предмет в чертёж.");
    }
  }

  #onDragOver(event) {
    event.target?.closest?.(".cb-drop")?.classList.add("dragover");
  }

  #onDragEnter(event) {
    event.target?.closest?.(".cb-drop")?.classList.add("dragover");
  }

  #onDragLeave(event) {
    const zone = event.target?.closest?.(".cb-drop");
    if ( zone && !zone.contains(event.relatedTarget) ) zone.classList.remove("dragover");
  }

  /* -------------------------------------------- */
  /*  Вспомогательные методы                      */
  /* -------------------------------------------- */

  async #saveAndRender(render = true) {
    if ( !this.#current ) return;
    await saveBlueprint(this.#current);
    this.#current = getBlueprints().find(blueprint => blueprint.id === this.blueprintId)
      ?? this.#current;
    await this.#syncRecipe();
    if ( render ) this.render();
  }

  /**
   * Ставит синхронизацию рецепта в очередь, чтобы быстрые сохранения подряд
   * не создали несколько макросов/предметов для одного чертежа.
   * @param {{explicit?: boolean}} [options]
   * @returns {Promise<object|null>}
   */
  #syncRecipe({ explicit = false } = {}) {
    this.#recipeSync = this.#recipeSync
      .catch(() => null)
      .then(() => this.#syncRecipeNow({ explicit }));
    return this.#recipeSync;
  }

  /**
   * Создаёт или обновляет предмет-рецепт и макрос для текущего чертежа.
   * При каждом сохранении чертежа рецепт в каталоге мира и макрос обновляются
   * автоматически. Копия рецепта в инвентарь выбранного токена создаётся
   * только по явному нажатию кнопки «Создать рецепт».
   * @param {{explicit?: boolean}} options
   * @returns {Promise<object|null>}
   */
  async #syncRecipeNow({ explicit = false } = {}) {
    if ( !game.user.isGM || !this.#current ) return null;
    if ( !this.#current.result ) {
      if ( explicit ) ui.notifications.warn("Крафт: сначала укажите итоговый предмет чертежа.");
      return null;
    }

    try {
      const actor = explicit ? await this.#resolveActor() : null;
      const { item, macro, actorItem, created } = await createRecipeDocuments(this.#current, actor);
      const anyCreated = created.item || created.macro || created.actorItem;

      if ( explicit ) {
        if ( anyCreated ) {
          const parts = [];
          if ( created.item ) parts.push(`предмет «${item.name}» — в каталог мира`);
          if ( created.macro ) parts.push(`макрос «${macro.name}»`);
          if ( created.actorItem && actor ) parts.push(`копия — в инвентарь «${actor.name}»`);
          ui.notifications.info(`Крафт: созданы ${parts.join(", ")}.`);
        }
        else {
          ui.notifications.info(`Крафт: рецепт «${item.name}» уже создан и обновлён.`);
        }
        if ( !actorItem ) {
          ui.notifications.warn("Крафт: актёр не выбран — предмет-рецепт есть только в каталоге мира.");
        }
      }
      else if ( created.item || created.macro ) {
        const parts = [];
        if ( created.item ) parts.push(`предмет-рецепт «${item.name}»`);
        if ( created.macro ) parts.push(`макрос «${macro.name}»`);
        ui.notifications.info(`Крафт: в каталоге мира созданы ${parts.join(" и ")}. Копию для токена можно добавить кнопкой «Создать рецепт».`);
      }

      return { item, macro, actorItem, created };
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось создать предмет-рецепт`, error);
      if ( explicit ) ui.notifications.error("Крафт: не удалось создать предмет-рецепт.");
      return null;
    }
  }

  async #resolveActor() {
    if ( !this.actorUuid ) return null;
    try {
      const document = await fromUuid(this.actorUuid);
      if ( document?.documentName === "Actor" ) return document;
      if ( document?.actor?.documentName === "Actor" ) return document.actor;
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось получить актёра ${this.actorUuid}`, error);
    }
    return null;
  }

  /**
   * @returns {{label: string, actors: {uuid: string, name: string, controlled: boolean, selected: boolean}[]}[]}
   */
  #collectActorGroups() {
    const sceneActors = [];
    const worldActors = [];
    const seen = new Set();

    const push = (collection, actor, name, controlled = false) => {
      if ( !actor || seen.has(actor.uuid) ) return;
      seen.add(actor.uuid);
      collection.push({
        uuid: actor.uuid,
        name: name || actor.name,
        controlled,
        selected: false
      });
    };

    if ( canvas?.ready && canvas.tokens?.placeables ) {
      for ( const token of canvas.tokens.placeables ) {
        const actor = token.actor;
        if ( !actor || !actor.testUserPermission(game.user, "OWNER") ) continue;
        push(sceneActors, actor, token.name, token.controlled);
      }
    }

    for ( const actor of game.actors ) {
      if ( !actor.testUserPermission(game.user, "OWNER") ) continue;
      push(worldActors, actor, actor.name);
    }

    const groups = [];
    if ( sceneActors.length ) groups.push({ label: "Токены на сцене", actors: sceneActors });
    if ( worldActors.length ) groups.push({ label: "Актёры мира", actors: worldActors });
    return groups;
  }
}

/**
 * Открывает окно чертежей (или поднимает уже открытое).
 * @param {string|null} [blueprintId]  Чертёж, который нужно выбрать.
 * @returns {CraftBlueprintsApp}
 */
export function openBlueprintsApp(blueprintId = null) {
  const existing = foundry.applications.instances.get("craft-blueprints");
  if ( existing ) {
    if ( blueprintId ) existing.blueprintId = blueprintId;
    existing.render({ force: true });
    existing.bringToFront?.();
    return existing;
  }

  const app = new CraftBlueprintsApp();
  if ( blueprintId ) app.blueprintId = blueprintId;
  app.render({ force: true });
  return app;
}
