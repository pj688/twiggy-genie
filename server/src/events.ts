import { EventEmitter } from 'node:events';
import type { OrderRecord } from './types.js';

class TwiggyEventBus extends EventEmitter {
  emitOrderUpdate(order: OrderRecord) {
    this.emit(`order:${order.id}`, order);
    this.emit(`user:${order.user_id}:order`, order);
  }

  emitGroupUpdate(code: string, payload: unknown) {
    this.emit(`group:${code}`, payload);
  }
}

export const eventBus = new TwiggyEventBus();
eventBus.setMaxListeners(200);
