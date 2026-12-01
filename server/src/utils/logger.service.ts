/** * Logger service providing consistent logging throughout the application */
class Logger {
  private serviceName: string;

  constructor(serviceName: string) {
    this.serviceName = serviceName;
  }

  info(message: string, ...args: any[]): void {
    console.log(`[INFO] [${this.serviceName}] ${message}`, ...args);
  }

  debug(message: string, ...args: any[]): void {
    console.debug(`[DEBUG] [${this.serviceName}] ${message}`, ...args);
  }

  warn(message: string, ...args: any[]): void {
    console.warn(`[WARN] [${this.serviceName}] ${message}`, ...args);
  }

  error(message: string, ...args: any[]): void {
    console.error(`[ERROR] [${this.serviceName}] ${message}`, ...args);
  }
}

/**
 * Factory for creating logger instances
 */
class LoggerFactory {
  private loggers: Map<string, Logger> = new Map();

  /**
   * Get a logger for a specific service
   */
  getLogger(serviceName: string): Logger {
    if (!this.loggers.has(serviceName)) {
      this.loggers.set(serviceName, new Logger(serviceName));
    }
    return this.loggers.get(serviceName)!;
  }
}

// Export a singleton instance
export const loggerFactory = new LoggerFactory();
