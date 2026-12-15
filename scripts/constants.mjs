export const MODULE_ID = "craft-blueprints";
export const SETTING_KEY = "blueprints";
export const DEFAULT_IMG = "icons/svg/item-bag.svg";

/**
 * Резервный список навыков для систем, которые не предоставляют CONFIG.DND5E.skills.
 * Ключи совпадают с ключами dnd5e, чтобы проверка работала и там.
 */
export const FALLBACK_SKILLS = [
  { key: "acr", label: "Акробатика" },
  { key: "ani", label: "Уход за животными" },
  { key: "arc", label: "Аркана" },
  { key: "ath", label: "Атлетика" },
  { key: "dec", label: "Обман" },
  { key: "his", label: "История" },
  { key: "ins", label: "Проницательность" },
  { key: "itm", label: "Запугивание" },
  { key: "inv", label: "Расследование" },
  { key: "med", label: "Медицина" },
  { key: "nat", label: "Природа" },
  { key: "prc", label: "Восприятие" },
  { key: "prf", label: "Выступление" },
  { key: "per", label: "Убеждение" },
  { key: "rel", label: "Религия" },
  { key: "slt", label: "Ловкость рук" },
  { key: "ste", label: "Скрытность" },
  { key: "sur", label: "Выживание" }
];
