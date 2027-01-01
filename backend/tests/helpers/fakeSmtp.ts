import { createServer, type Socket } from 'node:net'

export async function startFakeSmtp() {
  const messages: string[] = []
  const sockets = new Set<Socket>()
  const state = { rejectDelivery: false }
  const server = createServer(socket => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket))
    socket.setEncoding('utf8')
    socket.write('220 localhost test SMTP\r\n')
    let buffer = '', inData = false
    socket.on('data', chunk => {
      buffer += chunk
      while (true) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          messages.push(buffer.slice(0, end))
          buffer = buffer.slice(end + 5); inData = false
          socket.write(state.rejectDelivery ? '550 Test delivery rejected\r\n' : '250 Message accepted\r\n')
        } else {
          const end = buffer.indexOf('\r\n')
          if (end < 0) return
          const command = buffer.slice(0, end).toUpperCase(); buffer = buffer.slice(end + 2)
          if (command.startsWith('EHLO') || command.startsWith('HELO')) socket.write('250-localhost\r\n250 SIZE 1000000\r\n')
          else if (command === 'DATA') { inData = true; socket.write('354 Send message\r\n') }
          else if (command === 'QUIT') { socket.end('221 Goodbye\r\n'); return }
          else socket.write('250 OK\r\n')
        }
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('SMTP test server did not start')
  return { port: address.port, messages, state, close: async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  } }
}

export function invitationTokenFromEmail(message: string): string {
  const decoded = message.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  const token = decoded.match(/#token=([A-Za-z0-9_-]{43})/)?.[1]
  if (!token) throw new Error('No activation link found in test email')
  return token
}
