import {pathToFileURL} from 'node:url';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const module=await import(pathToFileURL(resolve(process.argv[2]||join(root,'models.mjs'))));
const available=typeof module.testConnection==='function';
console.log(`CONNECTION_API=${available}`);process.exitCode=available?0:1;
