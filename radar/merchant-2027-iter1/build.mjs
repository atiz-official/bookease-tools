import fs from 'node:fs';
const assets={};for(const [name,type]of [['index.html','text/html; charset=utf-8'],['app.js','text/javascript; charset=utf-8'],['style.css','text/css; charset=utf-8'],['logo.svg','image/svg+xml'],['plan.html','text/html; charset=utf-8']])assets['/'+name]={type,body:fs.readFileSync(name,'utf8')};
const state=fs.readFileSync('state.mjs','utf8').replace(/^export /gm,'');
const worker=fs.readFileSync('worker.mjs','utf8').replace(/^import .*;\r?\n/,'').replace(/^export default .*;\r?\n?/gm,'').replace(/^export /gm,'');
fs.mkdirSync('dist/server',{recursive:true});fs.writeFileSync('dist/server/index.js',state+'\n'+worker+'\nexport default createWorker('+JSON.stringify(assets)+');');
fs.mkdirSync('dist/.openai',{recursive:true});fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');fs.cpSync('drizzle','dist/drizzle',{recursive:true});
console.log('Built isolated merchant preview; no production bindings or credentials');
