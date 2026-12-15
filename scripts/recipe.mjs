import { MODULE_ID } from "./constants.mjs";
import { getSkillLabel } from "./skills.mjs";
import { normalizeBlueprint } from "./store.mjs";

/** Иконка предмета-рецепта. */
export const RECIPE_IMG = "icons/sundries/scrolls/scroll-bound-gold-brown.webp";

/** Иконка макроса крафта. */
export const RECIPE_MACRO_IMG = "icons/skills/trades/construction-carpentry-hammer.webp";

/**
 * Создаёт (или обновляет) предмет-рецепт и макрос для чертежа.
 * Предмет кладётся в каталог предметов мира и, если выбран актёр, копируется
 * в его инвентарь. Уже существующие и не изменившиеся документы не трогаются.
 * @param {object} blueprint
 * @param {Actor|null} [actor]
 * @returns {Promise<{
 *   item: Item,
 *   macro: Macro,
 *   actorItem: Item|null,
 *   created: {item: boolean, macro: boolean, actorItem: boolean}
 * }>}
 */
export async function createRecipeDocuments(blueprint, actor = null) {
  const bp = normalizeBlueprint(blueprint);
  const resultName = bp.result?.name || bp.name || "предмет";

  const macroResult = await upsertRecipeMacro(bp, resultName);
  const description = buildRecipeDescription(bp, resultName, macroResult.doc);
  const itemResult = await upsertRecipeItem(bp, resultName, description, macroResult.doc);

  let actorItem = null;
  let actorCreated = false;
  if ( actor ) {
    const actorResult = await upsertActorRecipe(bp, actor, itemResult.doc);
    actorItem = actorResult.doc;
    actorCreated = actorResult.created;
  }
  else {
    // Копии рецепта, уже выданные актёрам, тоже держим в актуальном состоянии.
    for ( const actorDoc of game.actors ?? [] ) {
      if ( !findRecipeItem(actorDoc.items, bp.id) ) continue;
      try {
        await upsertActorRecipe(bp, actorDoc, itemResult.doc);
      }
      catch ( error ) {
        console.warn(`${MODULE_ID} | Не удалось обновить копию рецепта у актёра «${actorDoc.name}»`, error);
      }
    }
  }

  return {
    item: itemResult.doc,
    macro: macroResult.doc,
    actorItem,
    created: {
      item: itemResult.created,
      macro: macroResult.created,
      actorItem: actorCreated
    }
  };
}

/**
 * Удаляет предметы-рецепты и макросы, связанные с чертежом: из каталога мира,
 * каталога макросов и инвентарей актёров.
 * @param {string} blueprintId
 * @returns {Promise<Document[]>} Удалённые документы.
 */
export async function removeRecipeDocuments(blueprintId) {
  if ( !blueprintId ) return [];

  const removed = [];
  for ( const item of findRecipeItems(game.items, blueprintId) ) {
    await item.delete();
    removed.push(item);
  }
  for ( const macro of findRecipeMacros(blueprintId) ) {
    await macro.delete();
    removed.push(macro);
  }
  for ( const actor of game.actors ?? [] ) {
    for ( const item of findRecipeItems(actor.items, blueprintId) ) {
      await item.delete();
      removed.push(item);
    }
  }
  return removed;
}

/* -------------------------------------------- */
/*  Макрос                                      */
/* -------------------------------------------- */

/**
 * Находит или создаёт макрос крафта.
 * @param {object} bp
 * @param {string} resultName
 * @returns {Promise<{doc: Macro, created: boolean}>}
 */
async function upsertRecipeMacro(bp, resultName) {
  const existing = findRecipeMacro(bp.id);
  const data = {
    name: `Крафт: ${resultName}`,
    type: "script",
    scope: "global",
    img: RECIPE_MACRO_IMG,
    command: buildMacroCommand(bp.id),
    flags: {
      [MODULE_ID]: {
        recipeMacro: true,
        blueprintId: bp.id
      }
    }
  };

  if ( existing ) {
    const current = existing.toObject?.() ?? existing;
    const changed = current.name !== data.name
      || current.type !== data.type
      || current.scope !== data.scope
      || current.img !== data.img
      || current.command !== data.command
      || current.flags?.[MODULE_ID]?.recipeMacro !== true
      || current.flags?.[MODULE_ID]?.blueprintId !== bp.id;
    if ( changed ) await existing.update(data);
    return { doc: existing, created: false };
  }

  const created = await Macro.create({
    ...data,
    ownership: {
      default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER
    }
  });
  return { doc: created, created: true };
}

/* -------------------------------------------- */
/*  Предмет-рецепт в каталоге мира              */
/* -------------------------------------------- */

/**
 * Находит или создаёт предмет-рецепт в каталоге мира.
 * @param {object} bp
 * @param {string} resultName
 * @param {string} description
 * @param {Macro} macro
 * @returns {Promise<{doc: Item, created: boolean}>}
 */
async function upsertRecipeItem(bp, resultName, description, macro) {
  const existing = findRecipeItem(game.items, bp.id);
  const data = {
    name: `Рецепт: ${resultName}`,
    type: getRecipeItemType(),
    img: RECIPE_IMG,
    system: buildItemSystem(description),
    flags: buildRecipeFlags(bp, macro)
  };

  if ( existing ) {
    if ( recipeItemChanged(existing, data) ) await existing.update(data);
    return { doc: existing, created: false };
  }

  const created = await Item.create(data);
  return { doc: created, created: true };
}

/**
 * Обновляет или добавляет копию рецепта в инвентарь актёра.
 * @param {object} bp
 * @param {Actor} actor
 * @param {Item} worldItem
 * @returns {Promise<{doc: Item, created: boolean}>}
 */
async function upsertActorRecipe(bp, actor, worldItem) {
  const existing = findRecipeItem(actor.items, bp.id);
  const data = worldItem.toObject();
  delete data._id;
  delete data.folder;
  delete data.sort;

  const payload = {
    name: data.name,
    img: data.img,
    system: data.system,
    flags: data.flags
  };

  if ( existing ) {
    if ( recipeItemChanged(existing, payload) ) await existing.update(payload);
    return { doc: existing, created: false };
  }

  const created = await actor.createEmbeddedDocuments("Item", [data]);
  return { doc: created?.[0] ?? null, created: !!created?.[0] };
}

/**
 * Проверяет, отличается ли существующий предмет-рецепт от желаемых данных.
 * Сравниваются только поля, которыми управляет модуль.
 * @param {Item} existing
 * @param {{name: string, img: string, system: object, flags: object}} data
 * @returns {boolean}
 */
function recipeItemChanged(existing, data) {
  const current = existing.toObject?.() ?? existing;
  const currentFlags = current.flags?.[MODULE_ID] ?? {};
  const nextFlags = data.flags?.[MODULE_ID] ?? {};
  if ( current.name !== data.name || current.img !== data.img ) return true;

  if ( currentFlags.recipeItem !== true ) return true;
  for ( const key of Object.keys(nextFlags) ) {
    if ( currentFlags[key] !== nextFlags[key] ) return true;
  }

  const currentSystem = current.system ?? {};
  const nextSystem = data.system ?? {};
  if ( currentSystem.description?.value !== nextSystem.description?.value ) return true;
  if ( "quantity" in nextSystem && currentSystem.quantity !== nextSystem.quantity ) return true;
  return false;
}

/**
 * Флаги предмета-рецепта.
 * @param {object} bp
 * @param {Macro} macro
 * @returns {object}
 */
function buildRecipeFlags(bp, macro) {
  return {
    [MODULE_ID]: {
      recipeItem: true,
      blueprintId: bp.id,
      resultUuid: bp.result?.uuid ?? "",
      macroUuid: macro.uuid
    }
  };
}

/* -------------------------------------------- */
/*  Поиск                                       */
/* -------------------------------------------- */

/**
 * @param {Iterable<Item>} collection
 * @param {string} blueprintId
 * @returns {Item[]}
 */
function findRecipeItems(collection, blueprintId) {
  const found = [];
  for ( const item of collection ?? [] ) {
    const flags = item.flags?.[MODULE_ID];
    if ( flags?.recipeItem && flags.blueprintId === blueprintId ) found.push(item);
  }
  return found;
}

/**
 * @param {Iterable<Item>} collection
 * @param {string} blueprintId
 * @returns {Item|null}
 */
function findRecipeItem(collection, blueprintId) {
  return findRecipeItems(collection, blueprintId)[0] ?? null;
}

/**
 * @param {string} blueprintId
 * @returns {Macro[]}
 */
function findRecipeMacros(blueprintId) {
  const found = [];
  for ( const macro of game.macros ?? [] ) {
    const flags = macro.flags?.[MODULE_ID];
    if ( flags?.recipeMacro && flags.blueprintId === blueprintId ) found.push(macro);
  }
  return found;
}

/**
 * @param {string} blueprintId
 * @returns {Macro|null}
 */
function findRecipeMacro(blueprintId) {
  return findRecipeMacros(blueprintId)[0] ?? null;
}

/* -------------------------------------------- */
/*  Описание и макрос                           */
/* -------------------------------------------- */

/**
 * HTML-описание рецепта.
 * @param {object} bp
 * @param {string} resultName
 * @param {Macro} macro
 * @returns {string}
 */
function buildRecipeDescription(bp, resultName, macro) {
  const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
  const name = escape(resultName);

  const materials = bp.materials.length
    ? `<ul>${bp.materials
      .map(material => `<li>${escape(material.name)} × ${material.quantity}</li>`)
      .join("")}</ul>`
    : "<p>Материалы не указаны.</p>";

  const tools = bp.tools.length
    ? `<p><strong>Инструменты:</strong> ${bp.tools.map(tool => escape(tool.name)).join(", ")}</p>`
    : "";

  const check = bp.skill
    ? `<p><strong>Проверка:</strong> ${escape(getSkillLabel(bp.skill))}, DC ${bp.dc}</p>`
    : "";

  const note = bp.description
    ? `<hr><p>${escape(bp.description).replaceAll("\n", "<br>")}</p>`
    : "";

  return `
    <h2>Подробный рецепт создания (${name})</h2>
    <p>Для того, чтобы создать <strong>${name}</strong>, нужны:</p>
    ${materials}
    ${tools}
    ${check}
    <p><strong>Макрос крафта:</strong> @UUID[${macro.uuid}]{${escape(macro.name)}} — нажмите, чтобы запросить бросок проверки (с преимуществом/помехой и ситуационным бонусом или штрафом) и выполнить крафт выбранным токеном или своим персонажем.</p>
    ${note}
  `;
}

/**
 * Команда макроса: крафт выбранным токеном или персонажем игрока.
 * @param {string} blueprintId
 * @returns {string}
 */
function buildMacroCommand(blueprintId) {
  const id = JSON.stringify(blueprintId);
  return `// Макрос создан модулем «Крафт: чертежи». Запускает запрос броска и крафт по чертежу.
const blueprintId = ${id};
const api = game.modules.get("${MODULE_ID}")?.api;
if ( !api?.craftFromMacro ) {
  ui.notifications.error("Модуль «Крафт: чертежи» не включён или устарел.");
  return;
}
// actor, token и character — переменные, которые Foundry передаёт в макрос.
const result = await api.craftFromMacro(blueprintId, { actor, token, character });
return result;
`;
}

/**
 * Тип предмета для рецепта.
 * @returns {string}
 */
function getRecipeItemType() {
  if ( CONFIG.DND5E ) return "loot";
  return Object.keys(CONFIG.Item?.typeLabels ?? {})[0] ?? "loot";
}

/**
 * Системные данные предмета-рецепта.
 * @param {string} description
 * @returns {object}
 */
function buildItemSystem(description) {
  if ( CONFIG.DND5E ) {
    return {
      description: { value: description },
      quantity: 1
    };
  }
  return { description: { value: description } };
}
