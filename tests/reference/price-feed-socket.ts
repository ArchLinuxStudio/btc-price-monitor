import type {
  SourceConnectionStatus, WebSocketLike, WebSocketConstructor, QuoteOrUtcOpenEvent, TimerHandle,
  SourceConfig, SocketHandlers,
} from "./price-feed-types.js";

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const exponent = Math.min(Math.max(0, attempt), 6);
  const base = Math.min(500 * (2 ** exponent), 30_000);
  const jitter = 0.75 + random() * 0.5;
  return Math.round(base * jitter);
}

export class ResilientSocket {
  declare config: SourceConfig;
  declare WebSocketImpl: WebSocketConstructor;
  declare handlers: SocketHandlers;
  declare now: () => number;
  declare socket: WebSocketLike | null;
  declare status: SourceConnectionStatus;
  declare stopped: boolean;
  declare reconnectAttempt: number;
  declare lastMessageAt: number;
  declare openedAt: number;
  declare lastQuoteAt: Record<string, number>;
  declare openTimer: TimerHandle | null;
  declare watchdogTimer: TimerHandle | null;
  declare reconnectTimer: TimerHandle | null;
  declare subscriptionAckTimer: TimerHandle | null;
  declare pendingSubscriptionAcks: Set<string>;

  constructor(
    config: SourceConfig,
    WebSocketImpl: WebSocketConstructor,
    handlers: SocketHandlers,
    now: () => number = () => Date.now(),
  ) {
    this.config = config;
    this.WebSocketImpl = WebSocketImpl;
    this.handlers = handlers;
    this.now = now;
    this.socket = null;
    this.status = "idle";
    this.stopped = true;
    this.reconnectAttempt = 0;
    this.lastMessageAt = 0;
    this.openedAt = 0;
    this.lastQuoteAt = Object.fromEntries(config.assets.map((asset) => [asset, 0]));
    this.openTimer = null;
    this.watchdogTimer = null;
    this.reconnectTimer = null;
    this.subscriptionAckTimer = null;
    this.pendingSubscriptionAcks = new Set();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < 2) {
      try {
        socket.close(1000, "monitor stopped");
      } catch {
        // The browser may reject close() while the handshake is still pending.
      }
    }
    this.setStatus("idle");
  }

  reconnectNow(): void {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer as TimerHandle);
    this.reconnectTimer = null;
    const socket = this.socket;
    if (socket && socket.readyState < 2) {
      try {
        socket.close(4001, "manual reconnect");
        return;
      } catch {
        // Fall through and open a fresh socket.
      }
    }
    if (socket && socket.readyState === 2) return;
    this.connect();
  }

  hasExpiredSentinelQuotes(now = this.now()): boolean {
    return this.config.sentinelAssets.some((asset) => {
      const lastQuoteAt = this.lastQuoteAt[asset] || this.openedAt;
      return now - lastQuoteAt > this.config.quoteTimeoutMs;
    });
  }

  connect(): void {
    if (this.stopped || this.socket) return;
    clearTimeout(this.reconnectTimer as TimerHandle);
    this.reconnectTimer = null;
    this.setStatus(this.reconnectAttempt === 0 ? "connecting" : "reconnecting");

    let socket: WebSocketLike;
    try {
      socket = new this.WebSocketImpl(this.config.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;
    this.openTimer = setTimeout(() => {
      if (socket === this.socket && socket.readyState !== 1) {
        try { socket.close(); } catch { /* no-op */ }
        this.socket = null;
        this.scheduleReconnect();
      }
    }, 12_000);

    socket.addEventListener("open", () => {
      if (socket !== this.socket || this.stopped) return;
      clearTimeout(this.openTimer as TimerHandle);
      this.openTimer = null;
      this.lastMessageAt = this.now();
      this.openedAt = this.lastMessageAt;
      for (const asset of this.config.assets) this.lastQuoteAt[asset] = 0;
      this.setStatus("open");

      for (const subscription of this.config.subscriptions) {
        socket.send(JSON.stringify(typeof subscription === "function" ? subscription() : subscription));
      }

      this.pendingSubscriptionAcks = new Set(this.config.subscriptionAckKeys || []);
      if (this.pendingSubscriptionAcks.size > 0) {
        this.subscriptionAckTimer = setTimeout(() => {
          if (socket === this.socket && socket.readyState === 1) {
            try { socket.close(4003, "subscription acknowledgement timeout"); } catch { /* no-op */ }
          }
        }, this.config.subscriptionAckTimeoutMs || 10_000);
      }

      this.watchdogTimer = setInterval(() => {
        if (socket !== this.socket || socket.readyState !== 1) return;
        const idleFor = this.now() - this.lastMessageAt;
        if (idleFor > this.config.idleTimeoutMs) {
          try { socket.close(4000, "feed timeout"); } catch { /* no-op */ }
          return;
        }
        // Custom products can legitimately go many seconds without a trade.
        // Only subscribed BTC/ETH sentinels may declare a shared ticker
        // subscription unhealthy; individual custom products become stale and
        // use the REST fallback without disrupting every other product.
        if (this.hasExpiredSentinelQuotes()) {
          try { socket.close(4002, "ticker timeout"); } catch { /* no-op */ }
          return;
        }
        if (this.config.pingMessage) {
          const ping = this.config.pingMessage();
          socket.send(typeof ping === "string" ? ping : JSON.stringify(ping));
        }
      }, 5_000);
    });

    socket.addEventListener("message", (event) => {
      if (socket !== this.socket || this.stopped) return;
      this.lastMessageAt = this.now();
      const events = this.config.parser(event.data, this.lastMessageAt);
      const quotes: QuoteOrUtcOpenEvent[] = [];
      let subscriptionFailed = false;
      for (const item of events) {
        if (item.kind === "subscriptionAck") {
          this.pendingSubscriptionAcks.delete(item.key);
          if (this.pendingSubscriptionAcks.size === 0) {
            clearTimeout(this.subscriptionAckTimer as TimerHandle);
            this.subscriptionAckTimer = null;
          }
        } else if (item.kind === "subscriptionError") {
          subscriptionFailed = true;
        } else {
          quotes.push(item);
        }
      }
      if (subscriptionFailed) {
        try { socket.close(4003, "subscription rejected"); } catch { /* no-op */ }
        return;
      }
      if (quotes.length > 0) {
        this.reconnectAttempt = 0;
        for (const item of quotes) {
          if (item.kind !== "utcOpen") this.lastQuoteAt[item.asset] = this.lastMessageAt;
        }
        this.handlers.onQuotes(quotes);
      }
    });

    socket.addEventListener("error", () => {
      if (socket !== this.socket || this.stopped) return;
      this.setStatus("reconnecting");
      try { socket.close(); } catch { /* close event or timeout will recover */ }
    });

    socket.addEventListener("close", () => {
      if (socket !== this.socket) return;
      this.socket = null;
      clearTimeout(this.openTimer as TimerHandle);
      clearInterval(this.watchdogTimer as TimerHandle);
      clearTimeout(this.subscriptionAckTimer as TimerHandle);
      this.openTimer = null;
      this.watchdogTimer = null;
      this.subscriptionAckTimer = null;
      this.pendingSubscriptionAcks.clear();
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.setStatus("reconnecting");
    const delay = reconnectDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  setStatus(status: SourceConnectionStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.handlers.onStatus(this.config.id, status);
  }

  clearTimers(): void {
    clearTimeout(this.openTimer as TimerHandle);
    clearTimeout(this.reconnectTimer as TimerHandle);
    clearInterval(this.watchdogTimer as TimerHandle);
    clearTimeout(this.subscriptionAckTimer as TimerHandle);
    this.openTimer = null;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.subscriptionAckTimer = null;
    this.pendingSubscriptionAcks.clear();
  }
}
