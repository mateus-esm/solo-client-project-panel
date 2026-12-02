import app from "./app";
import { logger } from "./lib/logger";
import { startRdoReminderJob } from "./lib/execution";
import { startHomologacaoDetailsReminderJob } from "./lib/homologacao-reminders";
import { startEnelGmailMonitor } from "./lib/homologacao-email-monitor";
import { resumeConcessionariaIndexing } from "./lib/concessionaria-norms";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startRdoReminderJob();
  startHomologacaoDetailsReminderJob();
  void startEnelGmailMonitor();
  void resumeConcessionariaIndexing().catch((err) => logger.error({ err }, "Failed to resume reference indexing"));
});
