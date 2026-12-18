import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['frontend/news-topics.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {filterNews,articleCount,topicNames,selectedNewsTopics,groupNews}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const data={type:'FeatureCollection',features:[
  {properties:{id:'a',source_url:'article-1',topics:['military','politics']}},
  {properties:{id:'b',source_url:'article-1',topics:'["military","politics"]'}},
  {properties:{id:'c',source_url:'article-2',topics:['resources']}},
  {properties:{id:'d',source_url:'article-3',topics:[]}},
]};
test('topics combine with OR and preserve all points for matching articles',()=>{const result=filterNews(data,true,['military','resources']);assert.equal(result.features.length,3);assert.equal(articleCount(result),2);assert.equal(data.features.length,4);});
test('no topics shows no points; disabling the restriction restores all',()=>{assert.equal(filterNews(data,true,[]).features.length,0);assert.equal(filterNews(data,false,[]),data);});
test('topic properties survive MapLibre string serialization and invalid state is ignored',()=>{assert.deepEqual(topicNames('["resources"]'),['Recursos naturales']);assert.deepEqual(selectedNewsTopics(['military','unknown']),['military']);assert.deepEqual(topicNames('bad JSON'),[]);});
test('group selector distinguishes articles from event records',()=>{const articles=groupNews(data.features);assert.equal(articles.length,3);assert.equal(articles[0].group_event_count,2);assert.equal(data.features[0].properties.group_event_count,undefined);});
