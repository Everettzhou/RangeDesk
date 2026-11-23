import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {Engine}=await import(pathToFileURL(resolve(process.argv[2])));
const available=Array.isArray(new Engine({origin:'http://127.0.0.1:12345',token:'fixture'}).snapshot().receipts);
console.log(`EXECUTION_RECEIPTS=${available}`);process.exitCode=available?0:1;
