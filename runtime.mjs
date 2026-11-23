import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import fs from 'node:fs';
export const requireRuntime=createRequire(process.env.RANGEDESK_DEPENDENCIES?resolve(process.env.RANGEDESK_DEPENDENCIES,'package.json'):import.meta.url);
export const APP_VERSION=JSON.parse(fs.readFileSync(new URL('./package.json',import.meta.url),'utf8')).version;
export const RELEASE_DIRECTORY='RangeDesk-'+APP_VERSION+'-win-x64';
export const packagedExecutable=(root=process.cwd())=>resolve(root,'release',RELEASE_DIRECTORY,'RangeDesk.exe');
export const packagedApp=(root=process.cwd())=>resolve(root,'release',RELEASE_DIRECTORY,'resources','app');
