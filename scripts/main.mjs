import { CraftBlueprintsApp, openBlueprintsApp } from "./app.mjs?v=4";
import { MODULE_ID, SETTING_KEY } from "./constants.mjs";
import { craftBlueprint } from "./crafting.mjs";
import { getBlueprint, getBlueprints, removeBlueprint, saveBlueprint } from "./store.mjs";

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTING_KEY, {
    name: "Чертежи крафта",
    hint: "Данные чертежей крафта, созданных через инструмент модуля.",
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  Hooks.on("getSceneControlButtons", addSceneControls);
});

Hooks.once("ready", () => {
  const module = game.modules.get(MODULE_ID);
  if ( module ) {
    module.api = {
      open: () => openBlueprintsApp(),
      app: CraftBlueprintsApp,
      craft: async (blueprintId, actor) => {
        const blueprint = getBlueprint(blueprintId);
        if ( !blueprint ) {
          ui.notifications.warn(`Крафт: чертёж «${blueprintId}» не найден.`);
          return null;
        }
        return craftBlueprint(blueprint, actor);
      },
      craftFromMacro,
      getBlueprints,
      getBlueprint,
      saveBlueprint,
      removeBlueprint
    };
  }

  // Игроки должны видеть изменения чертежей, сделанные ГМом.
  Hooks.on("updateSetting", setting => {
    if ( setting.key !== `${MODULE_ID}.${SETTING_KEY}` ) return;
    if ( game.user.isGM ) return;
    const app = foundry.applications.instances.get("craft-blueprints");
    if ( app?.rendered ) app.render();
  });
});

/**
 * Крафт по макросу предмета-рецепта.
 * Берёт актёра из контекста макроса (выбранный токен, персонаж игрока),
 * а если подходящего актёра нет — ГМу открывает окно выбора токена.
 * @param {string} blueprintId
 * @param {{actor?: Actor, token?: TokenDocument, character?: Actor}} [scope]
 * @returns {Promise<object|null>}
 */
async function craftFromMacro(blueprintId, scope = {}) {
  const blueprint = getBlueprint(blueprintId);
  if ( !blueprint ) {
    ui.notifications.warn("Крафт: чертёж для этого рецепта не найден. Возможно, он был удалён.");
    return null;
  }

  const actor = resolveMacroActor(scope);
  if ( !actor ) {
    if ( game.user.isGM ) {
      openBlueprintsApp(blueprintId);
      ui.notifications.info("Крафт: выберите токен в окне чертежей и нажмите «Создать предмет».");
      return null;
    }
    ui.notifications.warn("Крафт: выберите токен на сцене или назначьте себе персонажа (Game User Configuration → Character).");
    return null;
  }

  return craftBlueprint(blueprint, actor);
}

/**
 * Определяет актёра, который выполняет крафт по макросу.
 * @param {{actor?: Actor, token?: TokenDocument, character?: Actor}} [scope]
 * @returns {Actor|null}
 */
function resolveMacroActor(scope = {}) {
  const candidates = [];
  const push = document => {
    if ( document?.documentName === "Actor" ) candidates.push(document);
    else if ( document?.actor?.documentName === "Actor" ) candidates.push(document.actor);
  };

  push(scope.token);
  push(scope.actor);
  push(scope.character);
  push(game.user.character);

  if ( canvas?.ready ) {
    for ( const token of canvas.tokens?.controlled ?? [] ) push(token.actor);
  }

  return candidates.find(actor => actor.isOwner) ?? null;
}

/**
 * Добавляет отдельный инструмент на панель сцены.
 * @param {Record<string, object>} controls
 */
function addSceneControls(controls) {
  controls[MODULE_ID] = {
    name: MODULE_ID,
    title: "CRAFTBLUEPRINTS.Control.Title",
    icon: "fa-solid fa-hammer",
    order: 100,
    onChange: (event, active) => {
      if ( active ) openBlueprintsApp();
    },
    tools: {
      open: {
        name: "open",
        title: "CRAFTBLUEPRINTS.Control.Open",
        icon: "fa-solid fa-hammer",
        order: 1,
        button: true,
        onChange: (event, active) => {
          if ( active !== false ) openBlueprintsApp();
        }
      }
    }
  };
}
