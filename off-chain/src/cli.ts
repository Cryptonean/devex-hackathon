import { bundledBlueprint } from "./blueprint.js";
import { loadEnv } from "./node.js";

// Runnable entry point for `just dev` / `npm start`. The blueprint is bundled
// from ../blueprint/plutus.json before this runs (the npm "pre" hooks call
// scripts/bundle-blueprint.mjs).
//
//   npm start    # status: bundled blueprint + environment readiness

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function printStatus(): void {
  if (bundledBlueprint === null) {
    print("No blueprint bundled.");
    print("Build the on-chain component first:  just -f ../on-chain/Justfile build");
    return;
  }

  print("Bundled on-chain blueprint:");
  for (const validator of bundledBlueprint.validators) {
    print(`  ${validator.title}: ${validator.compiledCode.length} hex chars`);
  }
  print("");

  const env = loadEnv();
  if (!env.ok) {
    print("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) print(`  - ${key}`);
    return;
  }
  const target = env.env.provider.kind === "yaci" ? "a local devnet" : env.env.network;
  print(`Environment ready: transactions go to ${target}.`);
}

function main(): void {
  const [command] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      printStatus();
      break;
    default:
      throw new Error(`Unknown command "${command}". Use: status`);
  }
}

try {
  main();
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
