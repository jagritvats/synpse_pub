/**
 * Type stub for kafkajs — allows dynamic import without compile error.
 * kafkajs is an optional dependency; the system works without it via SyncEventBus.
 */
declare module "kafkajs" {
  export class Kafka {
    constructor(config: any);
    producer(config?: any): KafkaProducer;
    consumer(config?: any): KafkaConsumer;
    admin(): KafkaAdmin;
  }

  export interface KafkaProducer {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    send(record: {
      topic: string;
      messages: Array<{
        key?: string | Buffer | null;
        value: string | Buffer | null;
        headers?: Record<string, Buffer>;
      }>;
    }): Promise<any>;
  }

  export interface KafkaConsumer {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    subscribe(config: {
      topic: string;
      fromBeginning?: boolean;
    }): Promise<void>;
    run(config: {
      autoCommit?: boolean;
      eachMessage: (payload: EachMessagePayload) => Promise<void>;
    }): Promise<void>;
    commitOffsets(
      offsets: Array<{ topic: string; partition: number; offset: string }>
    ): Promise<void>;
  }

  export interface KafkaAdmin {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    describeCluster(): Promise<any>;
    listTopics(): Promise<string[]>;
    createTopics(config: { topics: any[] }): Promise<boolean>;
  }

  export interface KafkaMessage {
    key: Buffer | null;
    value: Buffer | null;
    timestamp: string;
    offset: string;
    headers?: Record<string, Buffer | undefined>;
  }

  export interface EachMessagePayload {
    topic: string;
    partition: number;
    message: KafkaMessage;
  }

  export enum CompressionTypes {
    None = 0,
    GZIP = 1,
    Snappy = 2,
    LZ4 = 3,
    ZSTD = 4,
  }

  export enum logLevel {
    NOTHING = 0,
    ERROR = 1,
    WARN = 2,
    INFO = 4,
    DEBUG = 5,
  }
}
