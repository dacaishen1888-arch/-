/** 与 source/src/sync.ts 的键规则保持一致。fl_ai（智谱 key）永远拒绝。 */
export const SEP = "\u001f";

const DOC = new Set([
  "fl_profile_v2",
  "fl_myfoods",
  "fl_tpl",
  "fl_tpl_def",
  "fl_supp_list",
  "fl_water_btns",
  "fl_week_plan",
  "fl_remind",
  "fl_remind_seen",
  "fl_day_targets",
  "fl_profile_v29",
  "fl_profile_v35",
  "fl_supp_whey_v46",
  "ct_barcodes_v47",
  "fl_goal_pace",
  "fl_adapt_undo",
  "fl_carb_rules",
]);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^\d{1,20}$/;

export function validSyncKey(key: string): boolean {
  if (!key || key.length > 80 || key.includes("fl_ai")) return false;
  if (DOC.has(key)) return true;
  const parts = key.split(SEP);
  const root = parts[0];
  const date = parts[1];
  if (!date || !DATE.test(date)) return false;
  if (root === "fl_log" || root === "fl_lifts") return parts.length === 3 && ID.test(parts[2] || "");
  if (root === "fl_body" || root === "fl_water" || root === "fl_supp" || root === "fl_day_kind") return parts.length === 2;
  return false;
}
