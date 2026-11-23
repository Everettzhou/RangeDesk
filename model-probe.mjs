import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const module=await import(pathToFileURL(resolve(process.argv[2])));
const available=typeof module.testConnection==='function';
console.log(`CONNECTION_API=${available}`);process.exitCode=available?0:1;
