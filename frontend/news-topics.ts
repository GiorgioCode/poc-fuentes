export const NEWS_TOPICS=[['military','Militares'],['international','Relaciones internacionales'],['politics','Política'],['resources','Recursos naturales'],['intelligence','Inteligencia y espionaje'],['cyber','Ciberseguridad'],['terrorism','Terrorismo y extremismo'],['sanctions','Sanciones y proliferación'],['infrastructure','Infraestructura crítica'],['organized_crime','Crimen organizado'],['influence','Desinformación e influencia']] as const;
export const INTELLIGENCE_TOPICS=NEWS_TOPICS.slice(4).map(([key])=>key);
export function readArray(value:unknown):any[]{if(Array.isArray(value))return value;if(typeof value==='string'){try{const parsed=JSON.parse(value);return Array.isArray(parsed)?parsed:[];}catch{}}return [];}
export function selectedNewsTopics(value:unknown):string[]{return readArray(value).filter(id=>NEWS_TOPICS.some(([key])=>key===id));}
export function topicNames(value:unknown){const topics=readArray(value);return NEWS_TOPICS.filter(([key])=>topics.includes(key)).map(([,label])=>label);}
export function filterNews(data:GeoJSON.FeatureCollection,enabled:boolean,selected:readonly string[]){
  if(!enabled)return data;
  return {...data,features:data.features.filter(f=>readArray(f.properties?.topics).some(topic=>selected.includes(topic)))};
}
export function articleCount(data?:GeoJSON.FeatureCollection){return new Set(data?.features.map(f=>f.properties?.source_url||f.properties?.id)).size;}
export function groupNews(features:GeoJSON.Feature[]){
  const articles=new Map<string,Record<string,any>>();
  for(const feature of features){const p=feature.properties||{},key=String(p.source_url||p.id);const old=articles.get(key);if(old)old.group_event_count++;else articles.set(key,{...p,group_event_count:1});}
  return [...articles.values()];
}
