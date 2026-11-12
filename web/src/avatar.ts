const tones = [
  'linear-gradient(155deg, #3a404a 0%, #121418 100%)',
  'linear-gradient(155deg, #2c313a 0%, #0c0e11 100%)',
  'linear-gradient(155deg, #4a5160 0%, #1a1e26 100%)',
  'linear-gradient(155deg, #343a44 0%, #101216 100%)',
  'linear-gradient(155deg, #555c69 0%, #22262e 100%)',
]

export function avatarBackground(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return tones[hash % tones.length] ?? tones[0]
}
