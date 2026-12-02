import path from 'node:path';
import { createApp } from './app';
import { AppDatabase } from './db';
import { NodemailerTransport } from './mailer/smtpMailer';
import { getLanUrls } from './network';
import { CampaignWorker } from './worker/campaignWorker';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH =
  process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'bulk-email.db');
const CLIENT_DIST_DIR = path.resolve(process.cwd(), 'dist', 'client');

const db = new AppDatabase(DB_PATH);
const transport = new NodemailerTransport();
const worker = new CampaignWorker(db, transport, () => {
  const lan = getLanUrls(PORT);
  return lan[0] ?? `http://localhost:${PORT}`;
});

const app = createApp({
  db,
  transport,
  worker,
  port: PORT,
  clientDistDir: CLIENT_DIST_DIR,
});

const server = app.listen(PORT, HOST, () => {
  worker.start();
  const lanUrls = getLanUrls(PORT);
  console.log('\n=================================================');
  console.log('  BulkMail Studio Server Running');
  console.log('=================================================');
  console.log(`  Desktop (local):  http://localhost:${PORT}`);
  if (lanUrls.length > 0) {
    for (const url of lanUrls) {
      console.log(`  Mobile / LAN:     ${url}`);
    }
  } else {
    console.log(`  LAN Binding:      http://${HOST}:${PORT}`);
  }
  console.log(`  SQLite Database:  ${DB_PATH}`);
  console.log('=================================================\n');
});

function shutdown() {
  worker.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
