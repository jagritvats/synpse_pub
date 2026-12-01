import { EventEmitter } from "events";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("SocialMessageBus");

export type SocialBusPayload =
  | { type: "message:new"; message: any }
  | { type: "message:sent"; message: any };

type Handler = (payload: SocialBusPayload) => void;

class SocialMessageBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  subscribe(userId: string, handler: Handler): () => void {
    this.emitter.on(userId, handler);
    logger.debug(
      `Subscriber added for user ${userId}, total: ${this.emitter.listenerCount(userId)}`
    );
    return () => {
      this.emitter.off(userId, handler);
      logger.debug(
        `Subscriber removed for user ${userId}, total: ${this.emitter.listenerCount(userId)}`
      );
    };
  }

  publish(userId: string, payload: SocialBusPayload): void {
    if (this.emitter.listenerCount(userId) === 0) return;
    this.emitter.emit(userId, payload);
  }
}

export const socialMessageBus = new SocialMessageBus();
