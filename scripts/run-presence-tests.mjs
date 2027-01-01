import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const files=fs.readdirSync(root).filter(name=>name.endsWith('-presence-test.mjs')).sort();
let failed=0;
for(const file of files){
  const result=spawnSync(process.execPath,[join(root,file),...process.argv.slice(2)],{cwd:root,stdio:'inherit',env:process.env});
  if(result.status!==0){failed++;console.error('PRESENCE_FAIL '+file);}
}
if(!files.length)throw Error('PRESENCE_TESTS_MISSING');
console.log(`PRESENCE_SUITE ${files.length-failed}/${files.length}`);
process.exitCode=failed?1:0;
