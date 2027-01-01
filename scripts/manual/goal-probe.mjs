import {pathToFileURL} from 'node:url';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {Engine}=await import(pathToFileURL(resolve(process.argv[2]||join(root,'engine.mjs'))));
const available=Object.hasOwn(new Engine({origin:'http://127.0.0.1:12345',token:'fixture'}).snapshot(),'acceptanceReport');
console.log(`GOAL_ACCEPTANCE=${available}`);process.exitCode=available?0:1;
