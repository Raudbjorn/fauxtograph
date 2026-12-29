import http from "node:http";
import { createApp } from "./app.js";
import { attachOfficeWsProxy } from "./proxy/officeProxy.js";
import { printStartupBanner } from "./splash.js";

const instance = createApp();
const { app, config } = instance;

const server = http.createServer(app);
if (config.officeUrl) {
  attachOfficeWsProxy(server, config.officeUrl);
}

server.listen(config.port, config.host, () => {
  printStartupBanner(config);
});

const shutdown = () => {
  instance.dispose();
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
