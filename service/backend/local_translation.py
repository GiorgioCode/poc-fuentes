"""CPU inference with installed Argos models; no runtime network requests."""
import json
import os
from functools import lru_cache
from pathlib import Path

from .core import ROOT

MODEL_DIR = Path(os.environ.get('CAPAS_TRANSLATION_MODELS', ROOT / '.cache' / 'translation-models'))
SOURCE_LANGUAGES = {'en','es','pt','fr','de','it','ru','uk','ar','zh','ja','ko','tr','fi','sv','nl','pl','he','hi'}


@lru_cache(maxsize=1)
def detector():
    from langid.langid import LanguageIdentifier, model
    return LanguageIdentifier.from_modelstring(model, norm_probs=True)


def detect(article):
    text = '\n'.join([article['title'], *article['paragraphs']])[:12000]
    code, confidence = detector().classify(text)
    # HTML language can refer to the site's interface. Prefer the article text
    # when the classifier is confident, retaining declared language otherwise.
    declared = article.get('language')
    return code if confidence >= .8 or not declared else declared


def route(source):
    pairs = [(source, 'es')] if source in ('en', 'pt') else [(source, 'en'), ('en', 'es')]
    if source == 'es':
        return []
    for first, second in pairs:
        folder = MODEL_DIR / 'packages' / f'{first}_{second}'
        splitter = MODEL_DIR / 'splitters' / (('zh-hans' if first == 'zh' else first) + '.onnx')
        if not (folder / 'model' / 'model.bin').is_file() or not any((folder / name).is_file() for name in ('sentencepiece.model','bpe.model')) or not splitter.is_file():
            return None
    return pairs


def version(source):
    pairs = route(source)
    if pairs is None:
        return None
    return '|'.join(f'{first}-{second}:' + json.loads(
        (MODEL_DIR / 'packages' / f'{first}_{second}' / 'metadata.json').read_text())['package_version']
        for first, second in pairs)


@lru_cache(maxsize=2)
def engine(source, target):
    import ctranslate2
    import sentencepiece
    from minisbd import SBDetect
    folder = MODEL_DIR / 'packages' / f'{source}_{target}'
    splitter = MODEL_DIR / 'splitters' / (('zh-hans' if source == 'zh' else source) + '.onnx')
    return (
        ctranslate2.Translator(str(folder / 'model'), device='cpu', compute_type='int8', inter_threads=1, intra_threads=2),
        sentencepiece.SentencePieceProcessor(model_file=str(folder / 'sentencepiece.model')) if (folder / 'sentencepiece.model').exists() else BPETokenizer(folder, source, target),
        SBDetect(str(splitter.resolve()), use_gpu=False, max_threads=2),
        json.loads((folder / 'metadata.json').read_text()).get('target_prefix', ''),
    )


class BPETokenizer:
    def __init__(self, folder, source, target):
        from sacremoses import MosesTokenizer, MosesDetokenizer, MosesPunctNormalizer
        from subword_nmt.apply_bpe import BPE
        self.tokenizer = MosesTokenizer(lang=source)
        self.detokenizer = MosesDetokenizer(lang=target)
        self.normalizer = MosesPunctNormalizer(lang=source)
        with (folder / 'bpe.model').open(encoding='utf-8') as stream:
            self.bpe = BPE(stream)

    def encode(self, text, out_type=str):
        return self.bpe.segment_tokens(self.tokenizer.tokenize(self.normalizer.normalize(text)))

    def decode(self, tokens):
        return self.detokenizer.detokenize(' '.join(tokens).replace('@@ ', '').split())


def translate_text(text, source):
    for first, second in route(source) or []:
        translator, tokenizer, splitter, prefix = engine(first, second)
        tokens = []
        for sentence in splitter.sentences(text):
            encoded = tokenizer.encode(sentence, out_type=str)
            # Explicit chunks avoid the inference engine's default truncation.
            tokens.extend(encoded[i:i+256] for i in range(0, len(encoded), 256))
        if not tokens:
            raise ValueError('No se pudo segmentar el texto de la noticia.')
        result = translator.translate_batch(tokens, beam_size=4, replace_unknowns=True,
            max_batch_size=1024, batch_type='tokens', max_input_length=0, max_decoding_length=1024,
            target_prefix=[[prefix]] * len(tokens) if prefix else None)
        values = [row.hypotheses[0] for row in result]
        text = ' '.join(tokenizer.decode(row[1:] if prefix and row and row[0] == prefix else row).strip() for row in values)
        if not text.strip():
            raise ValueError('El traductor local devolvió un texto vacío.')
    return text
