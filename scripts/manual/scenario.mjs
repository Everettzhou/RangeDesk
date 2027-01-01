import {resolve,dirname,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {Engine}=await import(pathToFileURL(resolve(process.argv[2]||join(root,'engine.mjs'))).href);
const e=new Engine({origin:'http://127.0.0.1:1',token:'unused'});
try{e.approve(e.requestPolicy({concurrency:2}),true);console.log('APPROVED concurrency='+e.policy.concurrency);}
catch(error){console.log('BLOCKED '+error.message+' concurrency='+e.policy.concurrency);}
