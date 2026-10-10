/**
 * 把用户输入变成 `LIKE ... ESCAPE '!'` 的「包含」模式。
 *
 * 用户输入里的 `%`、`_` 是普通字符，不是通配符——不转义的话，搜索 `%` 会命中每一篇文章。
 * 转义符取 `!`：SQLite 与 MySQL 写法一致，也避开了反斜杠在两边含义不同的坑。
 * 调用处的 SQL 要写成 `col LIKE :param ESCAPE '!'`。
 */
export const escapeLike = (value: string): string => value.replace(/[!%_]/g, (ch) => `!${ch}`);

/** `%value%`，value 中的通配符已转义。 */
export const containsPattern = (value: string): string => `%${escapeLike(value)}%`;
