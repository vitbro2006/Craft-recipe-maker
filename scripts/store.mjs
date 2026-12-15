import { DEFAULT_IMG, MODULE_ID, SETTING_KEY } from "./constants.mjs";
import { getSkillOptions } from "./skills.mjs";

/**
 * Сырые данные из мира (объект: id -> чертёж).
 * @returns {Record<string, object>}
 */
export function getRawBlueprints() {
  const value = game.settings.get(MODULE_ID, SETTING_KEY);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/**
 * Приводит чертёж к актуальному виду, заполняя отсутствующие поля.
 * @param {object} source
 * @returns {object}
 */
export function normalizeBlueprint(source = {}) {
  const tools = Array.isArray(source.tools)
    ? source.tools.map(normalizeItemRef).filter(ref => ref.name || ref.uuid)
    : (source.tool ? [normalizeItemRef(source.tool)] : []);

  const materials = Array.isArray(source.materials)
    ? source.materials.map(material => ({
      ...normalizeItemRef(material),
      quantity: normalizeQuantity(material?.quantity)
    })).filter(ref => ref.name || ref.uuid)
    : [];

  const result = source.result
    ? { ...normalizeItemRef(source.result), quantity: normalizeQuantity(source.result.quantity) }
    : null;

  return {
    id: source.id || `bp_${foundry.utils.randomID()}`,
    name: String(source.name ?? ""),
    img: source.img || result?.img || DEFAULT_IMG,
    description: String(source.description ?? ""),
    dc: normalizeNumber(source.dc, 15),
    skill: String(source.skill ?? ""),
    tools,
    materials,
    result,
    createdAt: Number(source.createdAt) || Date.now(),
    updatedAt: Number(source.updatedAt) || Date.now()
  };
}

/**
 * Все чертежи, отсортированные по названию.
 * @returns {object[]}
 */
export function getBlueprints() {
  return Object.values(getRawBlueprints())
    .map(normalizeBlueprint)
    .sort((a, b) => a.name.localeCompare(b.name, game.i18n?.lang || "ru"));
}

/**
 * @param {string} id
 * @returns {object|null}
 */
export function getBlueprint(id) {
  const source = getRawBlueprints()[id];
  return source ? normalizeBlueprint(source) : null;
}

/**
 * Сохраняет чертёж в настройках мира.
 * @param {object} blueprint
 * @returns {Promise<object>}
 */
export async function saveBlueprint(blueprint) {
  const normalized = normalizeBlueprint(blueprint);
  normalized.updatedAt = Date.now();

  const all = foundry.utils.deepClone(getRawBlueprints());
  all[normalized.id] = normalized;
  await game.settings.set(MODULE_ID, SETTING_KEY, all);
  return normalized;
}

/**
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function removeBlueprint(id) {
  const all = foundry.utils.deepClone(getRawBlueprints());
  if ( !(id in all) ) return;
  delete all[id];
  await game.settings.set(MODULE_ID, SETTING_KEY, all);
}

/**
 * Новый пустой чертёж с осмысленными значениями по умолчанию.
 * @returns {object}
 */
export function createBlueprint() {
  const skills = getSkillOptions();
  const skill = skills.some(option => option.key === "arc") ? "arc" : (skills[0]?.key ?? "");
  return normalizeBlueprint({
    id: `bp_${foundry.utils.randomID()}`,
    name: "Новый чертёж",
    dc: 15,
    skill,
    img: DEFAULT_IMG
  });
}

/**
 * @param {object} source
 * @returns {{uuid: string, sourceUuid: string, name: string, img: string, type: string}}
 */
function normalizeItemRef(source = {}) {
  const uuid = String(source.uuid ?? source.sourceUuid ?? "");
  return {
    uuid,
    sourceUuid: String(source.sourceUuid ?? uuid),
    name: String(source.name ?? ""),
    img: source.img || DEFAULT_IMG,
    type: String(source.type ?? "loot")
  };
}

/**
 * @param {*} value
 * @returns {number}
 */
function normalizeNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : fallback;
}

/**
 * @param {*} value
 * @returns {number}
 */
function normalizeQuantity(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 1;
}
