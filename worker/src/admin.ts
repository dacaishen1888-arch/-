/** 逗号分隔的管理员邮箱。空名单表示没有管理员。比较时忽略大小写和空格。 */
export function isAdminEmail(list: string | null | undefined, email: string | null | undefined): boolean {
  const wanted = (email || "").trim().toLowerCase();
  if (!wanted) return false;
  return (list || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .includes(wanted);
}
