export function shortResourceId(id: string, ids: string[]) {
  let length = Math.min(8, id.length)
  while (length < id.length && ids.some(other => other !== id && other.slice(0, length) === id.slice(0, length))) length++
  return id.slice(0, length)
}
