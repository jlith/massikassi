// Entry point for the Functions host.
import { app } from "@azure/functions";
import { routes } from "./functions";

for (const { name, ...options } of routes) {
  app.http(name, options);
}
