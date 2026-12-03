import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {resolve,join,basename,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {parse} from 'dotenv';
const root=resolve('.'),output=join(root,'.local/handoff');mkdirSync(output,{recursive:true});
if(!existsSync('database/snapshots/team-demo.sql')||!existsSync('database/snapshots/team-demo.manifest.json'))throw new Error('Run npm run data:export before packaging.');
const staging=mkdtempSync(join(output,'package-')),project=join(staging,'Res_sys_MVC'),archive=join(output,'Res_sys_MVC-team.zip');mkdirSync(project);
const files=['src','public','database','docs','scripts','tests','Dockerfile','compose.yaml','package.json','package-lock.json','.env.example','.gitignore','.dockerignore','README.md','TEAM-START.md'];
const filter=entry=>!['node_modules','.git','.local'].includes(basename(entry))&&(!/^\.env(?:\.|$)/.test(basename(entry))||basename(entry)==='.env.example');
try {
  for(const file of files)cpSync(join(root,file),join(project,file),{recursive:true,filter});
  if(existsSync(join(project,'.env')))throw new Error('Private environment configuration must not be included.');
  if(existsSync('.env')) {
    const secret=parse(readFileSync('.env')).VNP_HASH_SECRET;
    if(secret&&secret.length>=16&&readFileSync(join(project,'database/snapshots/team-demo.sql'),'utf8').includes(secret))throw new Error('Merchant secret must not appear in the snapshot.');
  }
  if(process.platform==='win32') {
    const quote=value=>"'"+value.replaceAll("'","''")+"'";
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Compress-Archive -LiteralPath ${quote(project)} -DestinationPath ${quote(archive)} -Force`],{stdio:'pipe'});
  } else execFileSync('zip',['-qr',archive,'Res_sys_MVC'],{cwd:staging,stdio:'pipe'});
  console.log('Created .local/handoff/Res_sys_MVC-team.zip with code and the test-data snapshot. Excluded .env, node_modules, .local, .git and source archives.');
} finally {
  if(!resolve(staging).startsWith(output+sep)||!basename(staging).startsWith('package-'))throw new Error('Unsafe package staging cleanup path');
  rmSync(staging,{recursive:true,force:true});
}
