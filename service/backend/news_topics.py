"""Explainable local topic hints, not verified full-article classifications."""
import re
import unicodedata
from collections import Counter
from urllib.parse import unquote, urlparse

TOPICS = {'military':'Militares', 'international':'Relaciones internacionales',
    'politics':'Política', 'resources':'Recursos naturales',
    'intelligence':'Inteligencia y espionaje', 'cyber':'Ciberseguridad',
    'terrorism':'Terrorismo y extremismo', 'sanctions':'Sanciones y proliferación',
    'infrastructure':'Infraestructura crítica', 'organized_crime':'Crimen organizado',
    'influence':'Desinformación e influencia'}
RULES_VERSION = 3
TERMS = {
    'military': 'military militar militares army armies navy naval airforce defense defence ejercito ejércitos armada guerra guerras war warfare troops tropas missile missiles misil misiles armament weapons armamento ceasefire tregua nato otan pentagon pentagono invasion invasion drone drones bombardment bombardeo'.split(),
    'international': 'diplomacy diplomatic diplomaticos diplomacia diplomatique ambassador embajador embassy embajada treaty tratado treaties bilateral multilateral geopolitical geopolitica geopolitics sanctions sanciones summit cumbre nato otan onu unsc'.split(),
    'politics': 'politics political politica politico politicos election elections electoral elecciones eleccion president presidente presidenta presidential presidencial government gobierno parliament parlamento congress congreso minister ministro ministra ministerio senate senado senator senador legislacion legislation referendum democracia democracy coup golpe impeachment oposicion opposition'.split(),
    'resources': 'petroleo petrolero petrolera petroliferos oil petroleum crudo gas naturalgas lng gnl mining mineria minero minera minerales mineral minerals lithium litio copper cobre cobalt cobalto nickel niquel manganese manganeso bauxite bauxita uranium uranio coal carbon rareearths tierrasraras aquifer acuifero drought sequia hydropower hidroenergia hidroelectrica hidrocarburos hydrocarbons deforestation deforestacion forestal forestry forests bosques fisheries pesca pesquero pesquera biodiversity biodiversidad'.split(),
    'intelligence':'espionage espionnage espionaje espia espias spy spies spying counterintelligence contrainteligencia covert mossad mi5 mi6 dgse'.split(),
    'cyber':'cyber cybersecurity ciberseguridad ciberataque ciberataques cyberattack cyberattacks ransomware malware hacker hackers hacking hackeo botnet phishing cve'.split(),
    'terrorism':'terrorism terrorist terrorists terrorismo terrorista terroristas extremism extremismo extremista extremistas jihadist jihadists yihadista yihadistas'.split(),
    'sanctions':'sanctions sanciones embargo embargos proliferation proliferacion nonproliferation'.split(),
    'infrastructure':'pipeline pipelines gasoducto gasoductos oleoducto oleoductos powergrid substation substations subestacion subestaciones blackout blackouts apagon apagones'.split(),
    'organized_crime':'cartel cartels carteles narcotrafico narcotraficante narcotraficantes mafia mafias smuggling contrabando'.split(),
    'influence':'disinformation misinformation desinformacion propaganda injerencia'.split(),
}


def words(value):
    normalized = ''.join(c for c in unicodedata.normalize('NFKD', str(value).lower()) if not unicodedata.combining(c))
    return set(re.findall(r'[^\W_]+', normalized, flags=re.UNICODE))


TERM_SETS = {key:words(' '.join(terms)) for key,terms in TERMS.items()}


def classify(props):
    evidence = {}
    code = str(props.get('event_code') or '')
    types = set(props.get('actor_types') or [])
    countries = set(props.get('actor_countries') or []) - {''}
    if 'SPY' in types:
        evidence['intelligence'] = 'Servicio o personal de inteligencia identificado por GDELT (SPY).'
    elif code in ('0214','0314','064','1014','1214'):
        evidence['intelligence'] = 'Código CAMEO '+code+': cooperación o intercambio de inteligencia/información.'
    if code.startswith('163'):
        evidence['sanctions'] = 'Código CAMEO '+code+': embargo, boicot o sanciones.'
    if 'MIL' in types:
        evidence['military'] = 'Actor militar identificado por GDELT (MIL).'
    elif re.fullmatch(r'\d{2,4}', code) and code[:2] in ('15','19','20'):
        evidence['military'] = 'Código CAMEO '+code+': postura de fuerza, combate o violencia masiva.'
    if types.intersection({'GOV','OPP','LEG','JUD'}):
        evidence['politics'] = 'Actor gubernamental, político, legislativo o judicial identificado por GDELT.'
    if 'IGO' in types or len(countries)>1 and types.intersection({'GOV','MIL','IGO'}):
        evidence['international'] = 'Organización intergubernamental o actores estatales de países distintos según GDELT.'
    elif re.fullmatch(r'\d{2,4}', code) and code.startswith('05'):
        evidence['international'] = 'Código CAMEO '+code+': cooperación diplomática.'
    # Only the published path: hostnames and tracking/query parameters are not
    # evidence of an article topic. No bulk scraping of publishers is performed.
    fields = [('enlace publicado', unquote(urlparse(str(props.get('source_url') or '')).path)),
        ('nombre de actores publicado', props.get('actors') or '')]
    for source, value in fields:
        tokens = words(value)
        for topic, terms in TERM_SETS.items():
            matches = sorted(tokens.intersection(terms))
            if matches and topic not in evidence:
                evidence[topic] = 'Coincidencia en '+source+': '+', '.join(matches[:5])+'.'
        if tokens.intersection({'water','agua'}) and tokens.intersection({'supply','shortage','rights','reservoir','irrigation','potable','abastecimiento','escasez','embalse','riego','recursos'}):
            evidence.setdefault('resources', 'Coincidencia sobre recursos hídricos en '+source+'.')
        if {'rare','earth'}.issubset(tokens) or {'tierras','raras'}.issubset(tokens):
            evidence.setdefault('resources', 'Coincidencia sobre tierras raras en '+source+'.')
        for topic, phrases in {
            'intelligence':[{'intelligence','agency'},{'intelligence','services'},{'inteligencia','servicios'},{'inteligencia','agencia'}],
            'sanctions':[{'nuclear','weapons'},{'armas','nucleares'},{'uranium','enrichment'},{'enriquecimiento','uranio'},{'export','controls'}],
            'infrastructure':[{'critical','infrastructure'},{'infraestructura','critica'},{'undersea','cable'},{'submarine','cables'},{'cables','submarinos'},{'electric','grid'}],
            'organized_crime':[{'organized','crime'},{'crimen','organizado'},{'money','laundering'},{'lavado','dinero'},{'human','trafficking'},{'drug','trafficking'}],
            'influence':[{'influence','operations'},{'operaciones','influencia'},{'foreign','interference'}],
        }.items():
            if any(phrase.issubset(tokens) for phrase in phrases):
                evidence.setdefault(topic, 'Coincidencia contextual en '+source+'.')
    return evidence


def annotate_topics(payload):
    if payload.get('topic_rules_version') == RULES_VERSION:
        return payload
    features = payload.get('data', {}).get('features', [])
    # One article may describe several events. Share its topic hints across its
    # points; never infer a shared topic from the publisher domain alone.
    articles = {}
    for point in features:
        props = point['properties']
        articles.setdefault(props.get('source_url') or '', {}).update(classify(props))
    counts = Counter()
    for evidence in articles.values():
        counts.update(evidence.keys())
    for point in features:
        props = point['properties']
        evidence = articles[props.get('source_url') or '']
        props['topics'] = [topic for topic in TOPICS if topic in evidence]
        props['topic_evidence'] = [{'topic':topic, 'label':TOPICS[topic], 'reason':evidence[topic]} for topic in TOPICS if topic in evidence]
    payload.update(topic_rules_version=RULES_VERSION, topic_summary={
        'articles':len(articles), 'matched_articles':sum(bool(e) for e in articles.values()),
        'counts':dict(counts), 'labels':TOPICS,
        'note':'Clasificación orientativa por códigos/actores GDELT y términos del enlace o nombre de actores. No verifica el texto completo; puede omitir noticias o incluir coincidencias imprecisas.'})
    return payload
