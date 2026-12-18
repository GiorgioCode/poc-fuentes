import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['frontend/motion.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {motionProjection,splitDateline,ageText}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const now=Date.now(),fresh={observed_at:new Date(now-1000).toISOString(),speed_knots:360,course_deg:90,altitude_ft:30000};
test('projection uses knots and minutes along the reported ground course',()=>{
  const result=motionProjection('aircraft',[0,0],fresh,now);
  const end=result.lines[0].at(-1);
  assert.ok(Math.abs(end[0]-.1999)<.001);assert.ok(Math.abs(end[1])<.001);
  assert.match(result.note,/no es una ruta confirmada/);
  assert.equal(result.minutes,2);
});
test('stale, future, missing and stationary data never produce invented tracks',()=>{
  for(const props of [{...fresh,observed_at:new Date(now-100000).toISOString()},{...fresh,observed_at:new Date(now+60000).toISOString()},{...fresh,speed_knots:null},{...fresh,course_deg:360},{...fresh,course_deg:''},{...fresh,speed_knots:0},{...fresh,altitude_ft:'ground'}])assert.equal(motionProjection('aircraft',[0,0],props,now).lines.length,0);
  assert.equal(motionProjection('vessels',[0,0],{...fresh,speed_knots:10,nav_status_code:5},now).lines.length,0);
  assert.equal(motionProjection('vessels',[0,0],{...fresh,speed_knots:10,course_deg:null,heading:95},now).lines.length,0);
  assert.equal(motionProjection('trains',[0,0],fresh,now).lines.length,0);
});
test('dateline crossing splits the path without a line across the world',()=>{
  const lines=splitDateline([[179,10],[-179,12],[-178,13]]);
  assert.equal(lines.length,2);assert.deepEqual(lines[0].at(-1),[180,11]);assert.deepEqual(lines[1][0],[-180,11]);
  for(const line of lines)for(let i=1;i<line.length;i++)assert.ok(Math.abs(line[i][0]-line[i-1][0])<=180);
  assert.equal(motionProjection('aircraft',[179.99,10],fresh,now).lines.length,2);
});
test('age labels keep missing dates distinct from current observations',()=>{assert.equal(ageText(null,now),'Fecha no publicada');assert.equal(ageText(new Date(now-180000).toISOString(),now),'Hace 3 min');});
