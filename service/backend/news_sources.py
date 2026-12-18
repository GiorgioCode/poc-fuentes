"""Public editorial feeds verified against the production HTTP/XML reader.

Verification evidence: artifacts/news-sources-probe.json (2026-11-30).
Keep original article links and editorial attribution. Focus describes each feed,
not an assertion that every article belongs to that category. No API key needed.
Publisher groups avoid counting language editions or verified sister titles twice.
Group references: France Médias Monde /le-groupe/; Escenario Mundial /equipo-editorial/.
"""

SOURCES = [
    {'id': 'bbc', 'name': 'BBC Mundo', 'url': 'https://feeds.bbci.co.uk/mundo/rss.xml', 'hosts': ('bbc.com', 'bbc.co.uk'), 'language': 'es', 'focus': 'general', 'publisher_group': 'bbc'},
    {'id': 'dw', 'name': 'DW Español', 'url': 'https://rss.dw.com/rdf/rss-sp-all', 'hosts': ('dw.com',), 'language': 'es', 'focus': 'general', 'publisher_group': 'dw'},
    {'id': 'france24', 'name': 'France 24 Español', 'url': 'https://www.france24.com/es/rss', 'hosts': ('france24.com',), 'language': 'es', 'focus': 'general', 'publisher_group': 'france-medias-monde'},
    {'id': 'onu', 'name': 'Noticias ONU', 'url': 'https://news.un.org/feed/subscribe/es/news/all/rss.xml', 'hosts': ('news.un.org',), 'language': 'es', 'focus': 'international', 'publisher_group': 'onu'},
    {'id': 'rfi', 'name': 'RFI Español', 'url': 'https://www.rfi.fr/es/rss', 'hosts': ('rfi.fr',), 'language': 'es', 'focus': 'general', 'publisher_group': 'france-medias-monde'},
    {'id': 'elpais', 'name': 'El País Internacional', 'url': 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/internacional/portada', 'hosts': ('elpais.com',), 'language': 'es', 'focus': 'general', 'publisher_group': 'elpais'},
    {'id': 'ordenmundial', 'name': 'El Orden Mundial', 'url': 'https://elordenmundial.com/feed/', 'hosts': ('elordenmundial.com',), 'language': 'es', 'focus': 'international', 'publisher_group': 'ordenmundial'},
    {'id': 'descifrandoguerra', 'name': 'Descifrando la Guerra', 'url': 'https://www.descifrandolaguerra.es/rss.xml', 'hosts': ('descifrandolaguerra.es',), 'language': 'es', 'focus': 'defense', 'publisher_group': 'descifrandoguerra'},
    {'id': 'escenariomundial', 'name': 'Escenario Mundial', 'url': 'https://www.escenariomundial.com/feed/', 'hosts': ('escenariomundial.com',), 'language': 'es', 'focus': 'international', 'publisher_group': 'blue-field-media'},
    {'id': 'zonamilitar', 'name': 'Zona Militar', 'url': 'https://www.zona-militar.com/feed/', 'hosts': ('zona-militar.com',), 'language': 'es', 'focus': 'defense', 'publisher_group': 'blue-field-media'},
    {'id': 'globalvoices_es', 'name': 'Global Voices Español', 'url': 'https://es.globalvoices.org/feed/', 'hosts': ('es.globalvoices.org',), 'language': 'es', 'focus': 'investigation', 'publisher_group': 'globalvoices_es'},
    {'id': 'bbc_world', 'name': 'BBC World', 'url': 'https://feeds.bbci.co.uk/news/world/rss.xml', 'hosts': ('bbc.com', 'bbc.co.uk'), 'language': 'en', 'focus': 'general', 'publisher_group': 'bbc'},
    {'id': 'aljazeera', 'name': 'Al Jazeera', 'url': 'https://www.aljazeera.com/xml/rss/all.xml', 'hosts': ('aljazeera.com',), 'language': 'en', 'focus': 'general', 'publisher_group': 'aljazeera'},
    {'id': 'npr', 'name': 'NPR World', 'url': 'https://feeds.npr.org/1004/rss.xml', 'hosts': ('npr.org',), 'language': 'en', 'focus': 'general', 'publisher_group': 'npr'},
    {'id': 'bellingcat', 'name': 'Bellingcat', 'url': 'https://www.bellingcat.com/feed/', 'hosts': ('bellingcat.com',), 'language': 'en', 'focus': 'intelligence', 'publisher_group': 'bellingcat'},
    {'id': 'therecord', 'name': 'The Record', 'url': 'https://therecord.media/feed', 'hosts': ('therecord.media',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'therecord'},
    {'id': 'securityweek', 'name': 'SecurityWeek', 'url': 'https://www.securityweek.com/feed/', 'hosts': ('securityweek.com',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'securityweek'},
    {'id': 'krebsonsecurity', 'name': 'Krebs on Security', 'url': 'https://krebsonsecurity.com/feed/', 'hosts': ('krebsonsecurity.com',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'krebsonsecurity'},
    {'id': 'bleepingcomputer', 'name': 'BleepingComputer', 'url': 'https://www.bleepingcomputer.com/feed/', 'hosts': ('bleepingcomputer.com',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'bleepingcomputer'},
    {'id': 'cyberscoop', 'name': 'CyberScoop', 'url': 'https://cyberscoop.com/feed/', 'hosts': ('cyberscoop.com',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'cyberscoop'},
    {'id': 'occrp', 'name': 'OCCRP', 'url': 'https://www.occrp.org/en/feed', 'hosts': ('occrp.org',), 'language': 'en', 'focus': 'investigation', 'publisher_group': 'occrp'},
    {'id': 'icij', 'name': 'ICIJ', 'url': 'https://www.icij.org/feed/', 'hosts': ('icij.org',), 'language': 'en', 'focus': 'investigation', 'publisher_group': 'icij'},
    {'id': 'propublica', 'name': 'ProPublica', 'url': 'https://www.propublica.org/feeds/propublica/main', 'hosts': ('propublica.org',), 'language': 'en', 'focus': 'investigation', 'publisher_group': 'propublica'},
    {'id': 'theintercept', 'name': 'The Intercept', 'url': 'https://theintercept.com/feed/?rss', 'hosts': ('theintercept.com',), 'language': 'en', 'focus': 'investigation', 'publisher_group': 'theintercept'},
    {'id': 'responsiblestatecraft', 'name': 'Responsible Statecraft', 'url': 'https://responsiblestatecraft.org/feeds/feed.rss', 'hosts': ('responsiblestatecraft.org',), 'language': 'en', 'focus': 'international', 'publisher_group': 'responsiblestatecraft'},
    {'id': 'warontherocks', 'name': 'War on the Rocks', 'url': 'https://warontherocks.com/feed/', 'hosts': ('warontherocks.com',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'warontherocks'},
    {'id': 'breakingdefense', 'name': 'Breaking Defense', 'url': 'https://breakingdefense.com/feed/', 'hosts': ('breakingdefense.com',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'breakingdefense'},
    {'id': 'usninews', 'name': 'USNI News', 'url': 'https://news.usni.org/feed', 'hosts': ('news.usni.org',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'usninews'},
    {'id': 'defenseone', 'name': 'Defense One', 'url': 'https://www.defenseone.com/rss/all/', 'hosts': ('defenseone.com',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'defenseone'},
    {'id': 'thewarzone', 'name': 'The War Zone', 'url': 'https://www.twz.com/feed', 'hosts': ('twz.com',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'thewarzone'},
    {'id': 'navalnews', 'name': 'Naval News', 'url': 'https://www.navalnews.com/feed/', 'hosts': ('navalnews.com',), 'language': 'en', 'focus': 'defense', 'publisher_group': 'navalnews'},
    {'id': 'securityaffairs', 'name': 'Security Affairs', 'url': 'https://securityaffairs.com/feed', 'hosts': ('securityaffairs.com',), 'language': 'en', 'focus': 'cyber', 'publisher_group': 'securityaffairs'},
    {'id': 'hrw', 'name': 'Human Rights Watch', 'url': 'https://www.hrw.org/rss/news', 'hosts': ('hrw.org',), 'language': 'en', 'focus': 'investigation', 'publisher_group': 'hrw'},
    {'id': 'mongabay', 'name': 'Mongabay', 'url': 'https://news.mongabay.com/feed/', 'hosts': ('news.mongabay.com',), 'language': 'en', 'focus': 'resources', 'publisher_group': 'mongabay'},
]
