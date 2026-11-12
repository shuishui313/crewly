import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'

function scryptAsync(password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const N = 16384
  const r = 8
  const p = 1
  const hash = (await scryptAsync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 })) as Buffer
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${hash.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const N = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  const salt = Buffer.from(parts[4], 'hex')
  const expected = Buffer.from(parts[5], 'hex')
  const hash = (await scryptAsync(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 })) as Buffer
  if (hash.length !== expected.length) return false
  return timingSafeEqual(hash, expected)
}
