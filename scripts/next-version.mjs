import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['package.json','mobile/package.json','mobile/package-lock.json','compat/ios14/package.json','compat/ios14/package-lock.json','mobile/app.json'];
const inputs = files.map(name => [resolve(root,name), readFileSync(resolve(root,name),'utf8')]);
const app = JSON.parse(inputs.at(-1)[1]).expo;
const parts = app.version.split('.').map(Number);
if (parts.length !== 3 || !parts.every(Number.isSafeInteger)) throw new Error('无效的版本号');
parts[2]++;
const next = parts.join('.');
if (process.argv[2] !== next) throw new Error('下一版请运行 node scripts/next-version.mjs ' + next);
const outputs = inputs.map(([name, text]) => {
  const data = JSON.parse(text);
  const section = data.expo && name.endsWith('/app.json') ? data.expo : data;
  if (section.version !== app.version || (data.packages && data.packages[''].version !== app.version)) throw new Error(name + ' 版本不一致');
  section.version = next;
  if (data.packages) data.packages[''].version = next;
  if (section.android) {
    section.android.versionCode++;
    section.ios.buildNumber = String(Number(section.ios.buildNumber) + 1);
  }
  return [name, JSON.stringify(data,null,2)+'\n'];
});
for (const [name,text] of outputs) writeFileSync(name,text);
console.log(next);
