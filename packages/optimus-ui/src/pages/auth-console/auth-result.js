export function requireSuccess(result) {
  if (!result?.success) throw new Error(result?.msg || '操作未完成，请重试');
  return result.data;
}
