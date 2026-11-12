import type { Server } from 'node:http'
import { WebSocketServer } from 'ws'
import { one } from './db.js'
import { hashToken } from './session.js'

type Client = { socket: import('ws').WebSocket; userId: string }
const clients = new Set<Client>()

export function hashTokenFromCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

export async function userIdForToken(token: string | null): Promise<string | null> {
  if (!token) return null
  const row = await one<{ id: string }>(
    `select u.id from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)],
  )
  return row?.id ?? null
}

export function addClient(socket: import('ws').WebSocket, userId: string) {
  const client = { socket, userId }
  clients.add(client)
  socket.on('close', () => clients.delete(client))
}

export async function broadcast(channelId: string, event: object) {
  const { q } = await import('./db.js')
  const members = await q<{ user_id: string }>(`select user_id from channel_members where channel_id = $1`, [channelId])
  const ids = new Set(members.map((member) => member.user_id))
  const data = JSON.stringify(event)
  for (const client of clients) {
    if (ids.has(client.userId) && client.socket.readyState === 1) client.socket.send(data)
  }
}

export function broadcastAll(event: object) {
  const data = JSON.stringify(event)
  for (const client of clients) {
    if (client.socket.readyState === 1) client.socket.send(data)
  }
}

export function attachWebsocket(server: Server) {
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost')
    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    void (async () => {
      const token = hashTokenFromCookie(req.headers.cookie, 'crewly_session')
      const userId = await userIdForToken(token)
      if (!userId) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => addClient(ws, userId))
    })().catch(() => socket.destroy())
  })
}
