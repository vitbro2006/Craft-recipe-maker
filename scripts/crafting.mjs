import { DEFAULT_IMG, MODULE_ID } from "./constants.mjs";
import {
  addItemFromRef,
  consumeItem,
  findActorItem,
  getItemQuantity
} from "./items.mjs";
import { getSkillLabel, rollSkillCheck } from "./skills.mjs";
import { normalizeBlueprint } from "./store.mjs";

/** Активные крафты (по uuid актёра), чтобы повторный запуск не списал материалы дважды. */
const activeCrafts = new Set();

/**
 * Выполняет крафт по чертежу: проверяет инструменты и материалы, запрашивает
 * бросок проверки навыка (в dnd5e — через родное окно настройки броска с
 * преимуществом/помехой и ситуационным бонусом или штрафом), затем списывает
 * материалы и при успехе выдаёт итоговый предмет.
 * @param {object} blueprint
 * @param {Actor} actor
 * @returns {Promise<{success: boolean, total: number, roll: Roll, created: Item|null}|null>}
 */
export async function craftBlueprint(blueprint, actor) {
  const bp = normalizeBlueprint(blueprint);

  if ( !actor ) {
    ui.notifications.warn("Крафт: не выбран актёр или токен.");
    return null;
  }
  if ( !actor.isOwner ) {
    ui.notifications.warn(`Крафт: у вас нет прав на актёра «${actor.name}».`);
    return null;
  }
  if ( !bp.result ) {
    ui.notifications.warn(`Крафт: в чертеже «${bp.name}» не указан итоговый предмет.`);
    return null;
  }
  if ( !bp.skill ) {
    ui.notifications.warn(`Крафт: в чертеже «${bp.name}» не выбран навык проверки.`);
    return null;
  }

  const requirements = checkCraftRequirements(bp, actor);
  if ( !requirements.ok ) {
    ui.notifications.warn(requirements.message);
    return null;
  }

  const craftKey = actor.uuid ?? actor.id;
  if ( activeCrafts.has(craftKey) ) {
    ui.notifications.warn("Крафт: крафт этим актёром уже выполняется — завершите начатый бросок.");
    return null;
  }
  activeCrafts.add(craftKey);

  try {
    // Сначала запрашиваем бросок. Материалы не списываются, пока игрок не
    // подтвердит бросок в окне настройки: закрытие окна отменяет крафт.
    let roll;
    try {
      roll = await rollSkillCheck(actor, bp.skill);
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось выполнить бросок проверки навыка`, error);
      ui.notifications.error("Крафт: не удалось выполнить бросок проверки навыка.");
      return null;
    }
    if ( !roll ) return null;

    // Пока было открыто окно броска, инвентарь мог измениться — проверяем снова.
    const confirmed = checkCraftRequirements(bp, actor);
    if ( !confirmed.ok ) {
      ui.notifications.warn(confirmed.message);
      return null;
    }

    // Материалы списываются при любой проверке (и при успехе, и при провале)
    const consumed = [];
    try {
      for ( const { item, material } of confirmed.plan ) {
        consumed.push({ name: item.name, quantity: material.quantity });
        await consumeItem(item, material.quantity);
      }
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось списать материалы`, error);
      ui.notifications.error("Крафт: не удалось списать материалы.");
      return null;
    }

    const dc = Number(bp.dc) || 0;
    const skillLabel = getSkillLabel(bp.skill);
    const total = Number(roll?.total) || 0;
    const success = total >= dc;

    let created = null;
    let resultError = null;
    if ( success ) {
      try {
        created = await addItemFromRef(actor, bp.result, bp.result.quantity);
      }
      catch ( error ) {
        console.error(`${MODULE_ID} | Не удалось создать итоговый предмет`, error);
        resultError = error;
        ui.notifications.error(`Крафт: проверка пройдена, но предмет «${bp.result.name}» не создан.`);
      }
    }

    try {
      await postCraftMessage({
        blueprint: bp,
        actor,
        roll,
        total,
        dc,
        success,
        skillLabel,
        created,
        consumed,
        resultError
      });
    }
    catch ( error ) {
      console.error(`${MODULE_ID} | Не удалось опубликовать карточку крафта`, error);
    }

    return { success, total, roll, created };
  }
  finally {
    activeCrafts.delete(craftKey);
  }
}

/**
 * Проверяет наличие инструментов и материалов и составляет план их списания.
 * @param {object} bp
 * @param {Actor} actor
 * @returns {{ok: true, plan: {item: Item, material: object}[]}|{ok: false, message: string}}
 */
function checkCraftRequirements(bp, actor) {
  const missingTools = bp.tools.filter(tool => {
    const item = findActorItem(actor, tool);
    return !item || getItemQuantity(item) < 1;
  });
  if ( missingTools.length ) {
    const list = missingTools.map(tool => `«${tool.name}»`).join(", ");
    return {
      ok: false,
      message: `Крафт: у актёра «${actor.name}» нет инструмента: ${list}.`
    };
  }

  const plan = [];
  const missingMaterials = [];
  for ( const material of bp.materials ) {
    const item = findActorItem(actor, material);
    const available = item ? getItemQuantity(item) : 0;
    if ( !item || available < material.quantity ) {
      missingMaterials.push(`«${material.name}» (${available}/${material.quantity})`);
      continue;
    }
    plan.push({ item, material });
  }
  if ( missingMaterials.length ) {
    return {
      ok: false,
      message: `Крафт: не хватает материалов — ${missingMaterials.join(", ")}.`
    };
  }

  return { ok: true, plan };
}

/**
 * Публикует карточку крафта в чат.
 * @param {object} data
 * @returns {Promise<ChatMessage>}
 */
async function postCraftMessage({
  blueprint,
  actor,
  roll,
  total,
  dc,
  success,
  skillLabel,
  created,
  consumed,
  resultError
}) {
  const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
  const title = escape(blueprint.name || blueprint.result?.name || "Крафт");
  const image = escape(blueprint.result?.img || blueprint.img || DEFAULT_IMG);
  const formula = escape(roll?.formula || "");
  const breakdown = escape(roll?.result || "");
  const formulaText = [formula, breakdown !== formula ? breakdown : ""].filter(Boolean).join(" → ");
  const quantity = Math.max(1, Math.floor(Number(created?.system?.quantity ?? blueprint.result?.quantity) || 1));

  let outcome;
  if ( success && created ) {
    outcome = `Успех! Создан предмет: <strong>${escape(created.name)}</strong>${quantity > 1 ? ` ×${quantity}` : ""}.`;
  }
  else if ( success && resultError ) {
    outcome = "Проверка пройдена, но итоговый предмет создать не удалось.";
  }
  else if ( success ) {
    outcome = "Проверка пройдена.";
  }
  else {
    outcome = "Провал. Материалы израсходованы.";
  }

  const consumedText = consumed.length
    ? `<p class="cb-chat-consumed">Израсходовано: ${consumed
      .map(entry => `${escape(entry.name)}${entry.quantity > 1 ? ` ×${entry.quantity}` : ""}`)
      .join(", ")}</p>`
    : "";

  const content = `
    <div class="craft-blueprints-chat ${success ? "success" : "failure"}">
      <header class="cb-chat-header">
        <img src="${image}" alt="">
        <div>
          <h3>${title}</h3>
          <p class="cb-chat-sub">${escape(actor.name)} · ${escape(skillLabel)}</p>
        </div>
      </header>
      <div class="cb-chat-check">
        <span class="cb-chat-total">${total}</span>
        <span class="cb-chat-vs">против DC ${dc}</span>
        ${formulaText ? `<span class="cb-chat-formula">(${formulaText})</span>` : ""}
      </div>
      <p class="cb-chat-outcome">${outcome}</p>
      ${consumedText}
    </div>
  `;

  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: roll ? [roll] : [],
    sound: CONFIG.sounds?.dice,
    flags: {
      [MODULE_ID]: {
        blueprintId: blueprint.id,
        skill: blueprint.skill,
        dc,
        total,
        success
      }
    }
  });
}
