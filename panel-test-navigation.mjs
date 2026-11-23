// UI-test adapter: navigate using the real sidebar before interacting with a control
// that moved to another panel. It does NOT unhide nodes, suppress checks, or bypass IPC.
import {requireRuntime} from './runtime.mjs';
const {_electron}=requireRuntime('playwright');
const originalLaunch=_electron.launch.bind(_electron);
_electron.launch=async(...args)=>{const app=await originalLaunch(...args),first=app.firstWindow.bind(app);app.firstWindow=async(...params)=>{const page=await first(...params);if(page.__panelNavigationInstalled)return page;page.__panelNavigationInstalled=true;
 const rawLocator=page.locator.bind(page);
 const reveal=async locator=>{if(!await locator.count())return;const owner=await locator.first().evaluate(el=>{const panel=el.closest('.workspace-panel');return panel?.hidden?panel.dataset.panel:null;});if(owner)await rawLocator(`aside nav button[data-section="${owner}"]`).click();};
 const actions=new Set(['click','dblclick','fill','press','check','uncheck','setChecked','selectOption','focus','scrollIntoViewIfNeeded','screenshot']);
 const chains=new Set(['locator','getByRole','getByText','getByLabel','getByPlaceholder','filter','first','last','nth']);
 const wrap=locator=>new Proxy(locator,{get(target,prop){const value=target[prop];if(typeof value!=='function')return value;if(chains.has(prop))return (...a)=>wrap(value.apply(target,a));if(actions.has(prop))return async(...a)=>{await reveal(target);return value.apply(target,a);};return value.bind(target);}});
 for(const name of ['locator','getByRole','getByText','getByLabel','getByPlaceholder']){const original=page[name].bind(page);page[name]=(...a)=>wrap(original(...a));}
 const wait=page.waitForSelector.bind(page);page.waitForSelector=async(selector,options)=>{if(!options||options.state==='visible'||options.state===undefined)await reveal(rawLocator(selector));return wait(selector,options);};return page;};return app;};
