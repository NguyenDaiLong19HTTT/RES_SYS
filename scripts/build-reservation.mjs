import {build} from 'esbuild';
await build({entryPoints:['src/view/reservation/client/main.jsx'],bundle:true,outfile:'public/reservation/reservation.js',minify:true,format:'esm',jsx:'automatic',target:['es2022'],define:{'process.env.NODE_ENV':'"production"','import.meta.env.VITE_API_BASE_URL':'"/api/v1"'},legalComments:'eof'});
console.log('Built original reservation React views into public/reservation.');
