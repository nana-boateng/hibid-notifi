import { loadConfig } from './config';
import { AppDb } from './db';
import { ScanService } from './scanner';
import { buildRoutes } from './server-routes';

export async function startApp(): Promise<void> {
  const config = loadConfig();
  const db = new AppDb(config.dbPath);
  const scanner = new ScanService(db, config);

  const runAndLog = async (): Promise<void> => {
    try {
      const summary = await scanner.runScan();
      console.info(
        `[scan] lots=${summary.totalLots} candidates=${summary.totalCandidates} notified=${summary.totalNotified}`,
      );
    } catch (error) {
      console.error('[scan] failed', error);
    }
  };

  setInterval(() => {
    void runAndLog();
  }, config.scanIntervalMs);

  void runAndLog();

  Bun.serve({
    hostname: config.host,
    port: config.port,
    routes: buildRoutes({ config, db, scanner }),
  });

  console.info(`[server] http://${config.host}:${config.port}`);
}
