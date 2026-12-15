import { MODULE_ID } from "./constants.mjs";

/**
 * Создаёт компактную ссылку на предмет для хранения в чертеже.
 * Предпочтение отдаётся исходному UUID компендиума/мира, чтобы ссылка
 * не зависела от конкретного актёра.
 * @param {Item} document
 * @returns {{uuid: string, sourceUuid: string, name: string, img: string, type: string}}
 */
export function makeItemRef(document) {
  const uuid = document?._stats?.compendiumSource
    ?? document?.flags?.core?.sourceId
    ?? document?.uuid
    ?? "";

  return {
    uuid,
    sourceUuid: uuid,
    name: document?.name ?? "",
    img: document?.img ?? "icons/svg/item-bag.svg",
    type: document?.type ?? "loot"
  };
}

/**
 * Проверяет, ссылаются ли две записи на один и тот же предмет.
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
export function sameItemRef(a, b) {
  if ( !a || !b ) return false;
  const aKeys = [a.uuid, a.sourceUuid].filter(Boolean);
  const bKeys = [b.uuid, b.sourceUuid].filter(Boolean);

  // Если у обеих записей есть UUID, сравниваем только их: одинаковые названия
  // у разных предметов не должны склеиваться.
  if ( aKeys.length && bKeys.length ) return aKeys.some(key => bKeys.includes(key));
  return !!a.name && a.name === b.name;
}

/**
 * Ищет предмет в инвентаре актёра по ссылке из чертежа.
 * @param {Actor} actor
 * @param {object} ref
 * @returns {Item|null}
 */
export function findActorItem(actor, ref) {
  const items = Array.from(actor?.items ?? []);
  if ( !ref || !items.length ) return null;

  const keys = [ref.uuid, ref.sourceUuid].filter(Boolean);
  const bySource = items.find(item => keys.some(key =>
    item.uuid === key
    || item._stats?.compendiumSource === key
    || item.flags?.core?.sourceId === key
  ));
  if ( bySource ) return bySource;

  if ( ref.name ) {
    return items.find(item => item.name === ref.name) ?? null;
  }

  return null;
}

/**
 * Текущее количество предмета.
 * @param {Item} item
 * @returns {number}
 */
export function getItemQuantity(item) {
  const quantity = item?.system?.quantity ?? item?.system?.amount;
  const number = Number(quantity);
  return Number.isFinite(number) ? number : 1;
}

/**
 * Списывает предмет: уменьшает количество или удаляет его.
 * @param {Item} item
 * @param {number} amount
 * @returns {Promise<void>}
 */
export async function consumeItem(item, amount) {
  const quantity = getItemQuantity(item);
  const remaining = quantity - amount;

  if ( remaining <= 0 ) {
    await item.delete();
    return;
  }

  if ( "quantity" in (item.system ?? {}) ) {
    await item.update({ "system.quantity": remaining });
    return;
  }
  if ( "amount" in (item.system ?? {}) ) {
    await item.update({ "system.amount": remaining });
    return;
  }

  await item.delete();
}

/**
 * Кладёт предмет в инвентарь актёра на основе ссылки из чертежа.
 * @param {Actor} actor
 * @param {object} ref
 * @param {number} quantity
 * @returns {Promise<Item|null>}
 */
export async function addItemFromRef(actor, ref, quantity = 1) {
  const amount = Math.max(1, Math.floor(Number(quantity) || 1));

  let source = null;
  if ( ref?.uuid ) {
    try {
      source = await fromUuid(ref.uuid);
    }
    catch ( error ) {
      console.warn(`${MODULE_ID} | Не удалось найти исходный предмет ${ref.uuid}`, error);
    }
  }

  let data;
  if ( source?.documentName === "Item" ) {
    data = source.toObject();
  }
  else if ( ref?.name ) {
    data = { name: ref.name, type: ref.type || "loot", img: ref.img, system: {} };
  }
  else {
    throw new Error("Не указан предмет для создания");
  }

  delete data._id;
  delete data.folder;
  delete data.sort;

  const system = data.system ?? {};
  const hasQuantity = "quantity" in system;
  if ( hasQuantity ) system.quantity = amount;
  data.system = system;

  const created = await actor.createEmbeddedDocuments("Item", [data]);

  if ( !hasQuantity && amount > 1 ) {
    const copies = Array.from({ length: amount - 1 }, () => {
      const copy = foundry.utils.deepClone(data);
      delete copy._id;
      return copy;
    });
    if ( copies.length ) await actor.createEmbeddedDocuments("Item", copies);
  }

  return created?.[0] ?? null;
}

/**
 * Разбирает данные drag & drop от Foundry.
 * @param {object} data
 * @returns {Promise<Document|null>}
 */
export async function resolveDropData(data) {
  if ( data?.uuid ) {
    try {
      return await fromUuid(data.uuid);
    }
    catch ( error ) {
      console.warn(`${MODULE_ID} | Не удалось разобрать UUID ${data.uuid}`, error);
    }
  }

  if ( data?.data ) {
    try {
      return new CONFIG.Item.documentClass(data.data);
    }
    catch ( error ) {
      console.warn(`${MODULE_ID} | Не удалось создать предмет из drag & drop данных`, error);
    }
  }

  return null;
}
