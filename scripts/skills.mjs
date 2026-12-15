import { FALLBACK_SKILLS, MODULE_ID } from "./constants.mjs";

/**
 * Собирает список навыков из конфигурации системы (в первую очередь dnd5e).
 * @returns {{key: string, label: string}[]}
 */
export function getSkillOptions() {
  const configured = CONFIG.DND5E?.skills;
  if ( configured && typeof configured === "object" ) {
    return Object.entries(configured)
      .map(([key, value]) => {
        const rawLabel = typeof value === "string" ? value : (value?.label ?? key);
        return { key, label: localize(rawLabel) };
      })
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
  }
  return FALLBACK_SKILLS.map(skill => ({ ...skill }));
}

/**
 * Локализованное название навыка по его ключу.
 * @param {string} key
 * @returns {string}
 */
export function getSkillLabel(key) {
  if ( !key ) return "—";
  return getSkillOptions().find(skill => skill.key === key)?.label ?? key;
}

/**
 * Модификатор навыка у актёра.
 * Поддерживает dnd5e (`system.skills.*.total`) и простые системы.
 * @param {Actor} actor
 * @param {string} key
 * @returns {number}
 */
export function getSkillModifier(actor, key) {
  if ( !actor || !key ) return 0;

  const skill = actor.system?.skills?.[key];
  for ( const value of [skill?.total, skill?.mod, skill?.value] ) {
    if ( Number.isFinite(value) ) return value;
  }

  const abilityKey = CONFIG.DND5E?.skills?.[key]?.ability;
  const ability = abilityKey ? actor.system?.abilities?.[abilityKey] : null;
  for ( const value of [ability?.mod, ability?.total] ) {
    if ( Number.isFinite(value) ) return value;
  }

  const custom = actor.system?.[key];
  for ( const value of [custom?.total, custom?.mod, custom?.value] ) {
    if ( Number.isFinite(value) ) return value;
  }

  return 0;
}

/**
 * Запрашивает бросок проверки навыка.
 * В dnd5e открывается родное окно настройки броска (как у обычной проверки
 * навыка): можно выбрать преимущество/помеху, указать ситуационный бонус или
 * штраф, при необходимости сменить характеристику и режим броска. Карточку
 * броска в чат публикует сам модуль, поэтому у dnd5e отключено создание
 * отдельного сообщения. Если игрок закрыл окно, возвращается null.
 * В остальных системах — простой бросок d20 + модификатор навыка.
 * @param {Actor} actor
 * @param {string} skillKey
 * @returns {Promise<Roll|null>}
 */
export async function rollSkillCheck(actor, skillKey) {
  if ( CONFIG.DND5E?.skills?.[skillKey] && typeof actor.rollSkill === "function" ) {
    try {
      const rolls = await actor.rollSkill(
        { skill: skillKey },
        {},
        { create: false }
      );
      const roll = Array.isArray(rolls) ? rolls[0] : rolls;
      return roll ?? null;
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось открыть окно запроса броска навыка`, error);
      ui.notifications.error("Крафт: не удалось открыть окно запроса броска.");
      return null;
    }
  }

  const modifier = getSkillModifier(actor, skillKey);
  const formula = `1d20 ${modifier >= 0 ? "+" : "-"} ${Math.abs(modifier)}`;
  return new Roll(formula).evaluate();
}

/**
 * @param {string} value
 * @returns {string}
 */
function localize(value) {
  if ( !value ) return "";
  const localized = game.i18n.localize(value);
  return localized || value;
}
