/**
 * Requirement 3.1：命名空间与业务键组合成最终存储键。
 *
 * 分隔符 ":" 之前必须先转义原始字符串里的反斜杠，再转义分隔符本身
 * （标准的转义-分隔符编码顺序），否则形如 namespace="a:b"/key="c" 与
 * namespace="a"/key="b:c" 会在朴素拼接下产生同一个存储键——这正是
 * Property 9 要求在"命名空间/键包含分隔符"的极端输入下依然不发生
 * 交叉覆盖的原因。
 */
const SEPARATOR = ":";

function escapeSegment(segment: string): string {
    return segment.replace(/\\/g, "\\\\").replace(/:/g, "\\:");
}

export function buildCacheKey(namespace: string, key: string): string {
    return `${escapeSegment(namespace)}${SEPARATOR}${escapeSegment(key)}`;
}
