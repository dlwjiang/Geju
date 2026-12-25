import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type http from 'node:http';
import type { Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD_BYTES = 512 * 1024; // 512 KiB max incoming client message
const MAX_WS_BUFFER_BYTES = 1024 * 1024; // 1 MiB max unread receive buffer

export function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (socket.destroyed || !socket.writable) return;
  const body = JSON.stringify({ ok: false, error: reason });
  const statusText =
    statusCode === 400
      ? 'Bad Request'
      : statusCode === 401
        ? 'Unauthorized'
        : statusCode === 403
          ? 'Forbidden'
          : statusCode === 404
            ? 'Not Found'
            : statusCode === 429
              ? 'Too Many Requests'
              : statusCode === 503
                ? 'Service Unavailable'
                : 'Error';
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n` +
        'Connection: close\r\n' +
        '\r\n' +
        body
    );
  } catch {
    // ignore write failure
  }
  socket.destroy();
}

function encodeServerFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export class WebSocketConnection extends EventEmitter {
  private readonly socket: Duplex;
  private recvBuf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private fragOpcode: number | null = null;
  private fragChunks: Buffer[] = [];
  private fragBytes = 0;
  private closed = false;
  private closeSent = false;

  constructor(socket: Duplex, initialHead?: Buffer) {
    super();
    this.socket = socket;

    const netSock = socket as unknown as {
      setNoDelay?: (noDelay?: boolean) => void;
      setKeepAlive?: (enable?: boolean, initialDelay?: number) => void;
    };
    netSock.setNoDelay?.(true);
    netSock.setKeepAlive?.(true, 10_000);

    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('drain', () => {
      if (!this.closed) this.emit('drain');
    });
    socket.on('error', () => {
      this.cleanupClose();
    });
    socket.on('close', () => {
      this.cleanupClose();
    });
    socket.on('end', () => {
      this.cleanupClose();
    });

    if (initialHead && initialHead.length > 0) {
      queueMicrotask(() => {
        if (!this.closed) this.onData(initialHead);
      });
    }
  }

  get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed && !this.socket.writableEnded;
  }

  get bufferedAmount(): number {
    return this.socket.writableLength;
  }

  sendText(text: string): boolean {
    if (!this.isOpen) return false;
    try {
      const frame = encodeServerFrame(0x1, Buffer.from(text, 'utf8'));
      return this.socket.write(frame);
    } catch {
      this.cleanupClose();
      return false;
    }
  }

  ping(payload?: Buffer): boolean {
    if (!this.isOpen) return false;
    const data = payload ? payload.subarray(0, 125) : Buffer.alloc(0);
    try {
      return this.socket.write(encodeServerFrame(0x9, data));
    } catch {
      this.cleanupClose();
      return false;
    }
  }

  pong(payload?: Buffer): boolean {
    if (!this.isOpen) return false;
    const data = payload ? payload.subarray(0, 125) : Buffer.alloc(0);
    try {
      return this.socket.write(encodeServerFrame(0xa, data));
    } catch {
      this.cleanupClose();
      return false;
    }
  }

  close(code = 1000, reason = ''): void {
    if (!this.closeSent && this.isOpen) {
      this.closeSent = true;
      try {
        const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
        const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        this.socket.write(encodeServerFrame(0x8, payload));
      } catch {
        // ignore
      }
    }
    this.cleanupClose();
  }

  private cleanupClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.recvBuf = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    this.fragOpcode = null;
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
    this.emit('close');
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    if (this.recvBuf.length + chunk.length > MAX_WS_BUFFER_BYTES) {
      this.close(1009, 'Buffer overflow');
      return;
    }
    this.recvBuf = this.recvBuf.length === 0 ? chunk : Buffer.concat([this.recvBuf, chunk]);

    while (!this.closed && this.recvBuf.length >= 2) {
      const b0 = this.recvBuf[0];
      const b1 = this.recvBuf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        this.close(1002, 'Unsupported RSV bits');
        return;
      }
      // RFC 6455: all frames sent from client to server MUST be masked
      if (!masked) {
        this.close(1002, 'Unmasked client frame');
        return;
      }

      if (payloadLen === 126) {
        if (this.recvBuf.length < offset + 2) return;
        payloadLen = this.recvBuf.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.recvBuf.length < offset + 8) return;
        const bigLen = this.recvBuf.readBigUInt64BE(offset);
        if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }

      const maskLen = 4;
      if (this.recvBuf.length < offset + maskLen + payloadLen) {
        return;
      }

      const maskKey = this.recvBuf.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = this.recvBuf[offset + i] ^ maskKey[i & 3];
      }
      this.recvBuf = this.recvBuf.subarray(offset + payloadLen);

      // Control frames (opcode >= 0x8) must not be fragmented and have payload <= 125
      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          this.close(1002, 'Invalid control frame');
          return;
        }
        if (opcode === 0x8) {
          this.close(1000);
          return;
        }
        if (opcode === 0x9) {
          this.pong(payload);
          continue;
        }
        if (opcode === 0xa) {
          this.emit('pong', payload);
          continue;
        }
        this.close(1002, 'Unknown control opcode');
        return;
      }

      if (opcode === 0x0) {
        if (this.fragOpcode === null) {
          this.close(1002, 'Unexpected continuation frame');
          return;
        }
        this.fragBytes += payload.length;
        if (this.fragBytes > MAX_WS_PAYLOAD_BYTES) {
          this.close(1009, 'Fragmented message too large');
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const doneOp = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragBytes = 0;
          if (doneOp === 0x1) {
            this.emit('message', full.toString('utf8'));
          }
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragOpcode !== null) {
          this.close(1002, 'Interleaved data frame');
          return;
        }
        if (fin) {
          if (opcode === 0x1) {
            this.emit('message', payload.toString('utf8'));
          }
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.length;
        }
        continue;
      }

      this.close(1002, 'Unsupported opcode');
      return;
    }
  }
}

export function acceptWebSocketUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer
): WebSocketConnection | null {
  const upgrade = typeof req.headers.upgrade === 'string' ? req.headers.upgrade.toLowerCase() : '';
  const version = req.headers['sec-websocket-version'];
  const key = typeof req.headers['sec-websocket-key'] === 'string' ? req.headers['sec-websocket-key'].trim() : '';

  if (upgrade !== 'websocket' || version !== '13' || !key) {
    rejectUpgrade(socket, 400, 'Invalid WebSocket upgrade headers');
    return null;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_GUID, 'utf8')
    .digest('base64');

  try {
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        '\r\n'
    );
  } catch {
    socket.destroy();
    return null;
  }

  return new WebSocketConnection(socket, head);
}
