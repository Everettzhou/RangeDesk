import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {Engine}=await import(pathToFileURL(resolve(process.argv[2])).href);
const e=new Engine({origin:'http://127.0.0.1:1',token:'unused'});
try{e.approve(e.requestPolicy({concurrency:2}),true);console.log('APPROVED concurrency='+e.policy.concurrency);}
catch(error){console.log('BLOCKED '+error.message+' concurrency='+e.policy.concurrency);}
