/** Tessera - point d'entrée de `npm run check:launch` et de dist-server/launch.js (voir cli.ts) */
import { runLaunchCheck } from './cli';

process.exitCode = runLaunchCheck({ root: process.cwd(), env: process.env, json: process.argv.includes('--json'), print: line => console.log(line) });
