import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {Engine}=await import(pathToFileURL(resolve(process.argv[2])));
const available=Object.hasOwn(new Engine({origin:'http://127.0.0.1:12345',token:'fixture'}).snapshot(),'acceptanceReport');
console.log(`GOAL_ACCEPTANCE=${available}`);process.exitCode=available?0:1;
