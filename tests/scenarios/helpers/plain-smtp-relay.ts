/**
 * plain-smtp-relay.ts — an SMTP relay that takes a login but offers no STARTTLS: what the server sees
 * when the relay has no TLS, or when someone on the network path removed the offer. Mailpit cannot
 * play it: without its own settings it offers no login.
 */
import * as net from 'net';

export interface PlainSmtpRelay {
  host: string;
  port: number;
  /** Every command line received so far, over all connections. */
  commands: string[];
  close(): Promise<void>;
}

export async function startPlainSmtpRelay(): Promise<PlainSmtpRelay> {
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let buffered = '';
    socket.write('220 relay.arrakis.test ESMTP\r\n');
    socket.on('data', (data) => {
      buffered += data.toString('utf8');
      const lines = buffered.split('\r\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        commands.push(line);
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'EHLO') socket.write('250-relay.arrakis.test\r\n250 AUTH PLAIN\r\n');
        else if (verb === 'AUTH') socket.write('235 2.7.0 Accepted\r\n');
        else if (verb === 'QUIT') socket.end('221 Bye\r\n');
        else socket.write('502 5.5.1 Command not implemented\r\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the relay has no TCP port');
  return {
    host: '127.0.0.1',
    port: address.port,
    commands,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}
