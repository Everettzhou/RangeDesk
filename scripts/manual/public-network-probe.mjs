import {pathToFileURL} from 'node:url';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {Engine}=await import(pathToFileURL(resolve(process.argv[2]||join(root,'engine.mjs'))));
const available=new Engine({origin:'http://127.0.0.1:12345',token:'fixture'}).snapshot().environment==='local-fixture';
console.log(`NETWORK_ENVIRONMENT_TAG=${available}`);process.exitCode=available?0:1;
