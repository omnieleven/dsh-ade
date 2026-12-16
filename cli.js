#!/usr/bin/env node
import { discoverProviders, providerFile, catalogFile } from "./providers.js";
switch (process.argv[2]) {
  case "discover":
    console.log(JSON.stringify(discoverProviders(), null, 2));
    break;
  case "doctor":
    await import("./scripts/doctor.js");
    break;
  case "catalog":
    await import("./scripts/catalog.js");
    break;
  default:
    console.log(
      "Usage: dsh-ade discover | doctor [--list] | catalog\nProviders: " +
        providerFile +
        "\nCache: " +
        catalogFile,
    );
}
