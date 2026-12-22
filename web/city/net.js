/** 都市のリアルタイム接続（WebSocket）。切断されたら自動でつなぎ直す。 */
export class CitySocket {
  constructor(handlers) {
    this.handlers = handlers;
    this.ws = null;
    this.closedIntentionally = false;
    this.retryTimer = null;
    this.retryDelay = 1500;
    this.connected = false;
  }

  connect() {
    this.closedIntentionally = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/city`);
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.connected = true;
      this.retryDelay = 1500;
      this.handlers.onOpen?.();
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'welcome':
          this.handlers.onWelcome?.(msg);
          break;
        case 'tick':
          this.handlers.onTick?.(msg);
          break;
        case 'environment':
          this.handlers.onEnvironment?.(msg);
          break;
        case 'correct':
          this.handlers.onCorrect?.(msg);
          break;
        case 'error':
          this.handlers.onError?.(msg);
          break;
        case 'pong':
          break;
        default:
          break;
      }
    });
    ws.addEventListener('close', (ev) => {
      this.connected = false;
      this.handlers.onClose?.(ev.code, ev.reason);
      if (!this.closedIntentionally) {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.connect(), this.retryDelay);
        this.retryDelay = Math.min(8000, this.retryDelay * 1.6);
      }
    });
    ws.addEventListener('error', () => {
      /* close ハンドラーで再接続する */
    });
  }

  isOpen() {
    return this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  send(obj) {
    if (!this.isOpen()) return false;
    try {
      this.ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  enter(area, x, z) {
    const payload = { type: 'enter', area };
    if (typeof x === 'number' && typeof z === 'number') {
      payload.x = x;
      payload.z = z;
    }
    return this.send(payload);
  }

  move(x, y, z, yaw, state) {
    return this.send({
      type: 'move',
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      z: Math.round(z * 100) / 100,
      yaw: Math.round(yaw * 100) / 100,
      state,
    });
  }

  close() {
    this.closedIntentionally = true;
    clearTimeout(this.retryTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* すでに閉じた */
      }
    }
  }
}
