const tones = [
  '#555555',
  '#383838',
  '#626262',
  '#595959',
  '#292929',
]

export function avatarBackground(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return tones[hash % tones.length] ?? tones[0]
}
